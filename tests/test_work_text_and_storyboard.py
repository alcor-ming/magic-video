"""Text/font closure gates, inventory rule versions, storyboard split, receipts and rollback safety."""
from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import test_module_texts
import test_v370_cli as v370
import test_visual_diagnostics_cli as diagnose_fixture
from test_work_cli import WORK_CLI as cli
import appearance
import designs
import director_plan
import lines
import module_texts
import visual_plan

REPO = Path(__file__).resolve().parents[1]
# The tool version a rollback would return to: the baseline this change was gated on.
ROLLBACK_BASE = '9fbd112ce4f687038fcaf723c55fc36709453f0c'
CANVAS = '<canvas width="8" height="8"></canvas>'


def embedded(scene='S01', **fields):
    value = test_module_texts.inventory()
    value['items'][0] = {**value['items'][0], 'scene': scene, 'asset': 'project', 'kind': 'attached', **fields}
    return value


def graphics_only():
    return {'schema_version': 1, 'complete': True, 'items': [], 'dom_fonts': None}


class StoryboardTest(unittest.TestCase):
    def card(self, storyboard=None, rolls=False):
        card = designs._skeleton('board', 'design')
        card['capabilities'] = designs.legacy_capabilities('explainer')
        card['capabilities'].update(rolls=rolls, checks=['director'])
        if storyboard is not None:
            card['capabilities']['storyboard'] = storyboard
        designs._validate_card('board', card, strict=True)
        return card

    def parse(self, card, rows, scenes=('S01',)):
        metadata = {'line': {'id': card['id'], 'version': card['version']},
                    'design_snapshot': card, 'design_sha256': lines.card_digest(card)}
        table = '\n'.join(f'| {row[0]} | 口播 | 画面 | 任务 | | {row[1] if len(row) > 1 else ""} | |' for row in rows)
        text = '## 分镜表\n| 段 | 起点口播词 | 观众看到什么 | 本段任务 | 主体 | 错相例外 | 对象接续 |\n|---|---|---|---|---|---|---|\n' + table + '\n'
        return director_plan.parse(text, metadata, {scene: {} for scene in scenes})

    def kinds(self, result):
        return [(item['kind'], item.get('id')) for item in result['findings']]

    def test_storyboard_without_rolls_checks_director_rows_and_b_start(self):
        card = self.card({'enabled': True, 'start_roles': ['A', 'B']})
        result = self.parse(card, [('S01·B1',), ('S01·A1',), ('S01·B2',), ('S02·A1',), ('S02·B1',), ('S02·A2',)],
                            scenes=('S01', 'S02'))
        self.assertEqual([], result['findings'])
        self.assertEqual(['B', 'A', 'B'], [item['role'] for item in result['segments']['S01']])
        self.assertEqual('', result['segments']['S01'][0]['subject'])

    def test_default_start_is_a1_and_roles_alternate_with_their_own_numbers(self):
        card = self.card(rolls=True)
        self.assertEqual({'enabled': True, 'start_roles': ['A']}, designs.storyboard_policy(card['capabilities']))
        self.assertIn(('invalid_segment_sequence', 'S01·B1'), self.kinds(self.parse(card, [('S01·B1',)])))
        self.assertEqual([], self.parse(card, [('S01·A1',), ('S01·B1',), ('S01·A2',)])['findings'])
        for rows, bad in ((['S01·A1', 'S01·B1', 'S01·A3'], 'S01·A3'), (['S01·A1', 'S01·A2'], 'S01·A2'),
                          (['S01·A1', 'S01·B2'], 'S01·B2')):
            with self.subTest(rows=rows):
                self.assertIn(('invalid_segment_sequence', bad), self.kinds(self.parse(card, [(row,) for row in rows])))
        b_start = self.card({'enabled': True, 'start_roles': ['B']})
        self.assertIn(('invalid_segment_sequence', 'S01·A1'), self.kinds(self.parse(b_start, [('S01·A1',)])))

    def test_cut_handoff_needs_rolls(self):
        storyboard_only = self.card({'enabled': True})
        self.assertIn(('invalid_handoff', 'S01·B1'),
                      self.kinds(self.parse(storyboard_only, [('S01·A1',), ('S01·B1', 'cut')])))
        self.assertEqual([], self.parse(self.card(rolls=True), [('S01·A1',), ('S01·B1', 'cut')])['findings'])

    def test_disabled_storyboard_skips_the_table(self):
        card = self.card({'enabled': False})
        self.assertEqual({'S01': []}, self.parse(card, [('S01·B9',)])['segments'])


class ModuleTextRulesTest(unittest.TestCase):
    CASES = [('<canvas id="a"></canvas>', True), ("document.createElement('canvas')", True),
             ('document.createElement( "canvas" )', True), ('new OffscreenCanvas(4, 4)', True),
             ('<p>canvas is a word</p>', False), ("createElement('canvasy')", False)]

    def project(self, files):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        for name, text in files.items():
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).write_text(text)
        return root

    def test_new_canvas_rule_and_rollback_copy_share_cases(self):
        for text, expected in self.CASES:
            for suffix in ('.html', '.js', '.mjs', '.htm'):
                with self.subTest(text=text, suffix=suffix):
                    project = self.project({'scene' + suffix: text})
                    self.assertEqual(expected, module_texts.has_canvas_source(project))
                    self.assertEqual(expected, module_texts._rollback_has_canvas(project))
        ignored = self.project({'notes.txt': '<canvas>', 'node_modules/lib.js': '<canvas>', '.runtime/x.js': '<canvas>'})
        self.assertFalse(module_texts.has_canvas_source(ignored))
        self.assertFalse(module_texts._rollback_has_canvas(ignored))

    def test_inventory_need_and_version(self):
        canvas = self.project({'index.html': CANVAS})
        self.assertTrue(module_texts.needs_inventory(canvas))
        self.assertFalse(module_texts.needs_inventory(canvas, include_canvas=False))
        self.assertEqual(2, module_texts.texts_version(canvas))
        locked = self.project({'index.html': CANVAS, 'COMPONENT_LOCK.json': json.dumps({'components': [{'asset_kind': 'module'}]})})
        self.assertEqual(1, module_texts.texts_version(locked))
        self.assertFalse(module_texts._rollback_has_canvas(locked) and not module_texts._rollback_needs_inventory_v1(locked))
        plain = self.project({'index.html': '<p>text</p>'})
        self.assertFalse(module_texts.needs_inventory(plain))
        self.assertEqual(1, module_texts.texts_version(plain))
        broken = self.project({'index.html': '<p>x</p>', 'appearance-lock.json': '{broken'})
        with self.assertRaisesRegex(ValueError, 'appearance-lock.json'):
            module_texts.needs_inventory(broken)
        # A damaged component lock is never "no modules": it needs an inventory, and collection reports it.
        header = {'schema_version': 2, 'algorithm': 'component-package-sha256-v1'}
        self.assertFalse(module_texts.needs_inventory(self.project({'index.html': '<p>x</p>',
                                                                    'COMPONENT_LOCK.json': json.dumps({**header, 'components': []})})))
        for lock in ('{}', '{broken', json.dumps({**header, 'algorithm': 'other', 'components': []}),
                     *(json.dumps({**header, 'components': value}) for value in (None, {}, [1], 'module'))):
            damaged = self.project({'index.html': '<p>x</p>', 'COMPONENT_LOCK.json': lock})
            with self.subTest(lock=lock):
                self.assertTrue(module_texts.needs_inventory(damaged))
                with mock.patch.object(module_texts.subprocess, 'run', return_value=mock.Mock(stdout=json.dumps(graphics_only()))):
                    failed = module_texts.inventory_or_failure(damaged, [], {})
                self.assertEqual(['inventory_failed'], [item['kind'] for item in module_texts.blocking_errors(failed)])

    def test_unreadable_module_entries_are_inventory_failures(self):
        header = {'schema_version': 2, 'algorithm': 'component-package-sha256-v1'}
        for entry in ({'asset_kind': 'module', 'component_ref': 'clip@v1'},
                      {'asset_kind': 'module', 'vendor_path': 'vendor/components/clip/v1'},
                      {'asset_kind': 'module', 'component_ref': 'clip@v1', 'vendor_path': 'vendor/components/clip/v1'},
                      {'asset_kind': 'module', 'component_ref': 'clip@v1', 'vendor_path': '../outside'}):
            project = self.project({'index.html': CANVAS, 'COMPONENT_LOCK.json': json.dumps({**header, 'components': [entry]})})
            with self.subTest(entry=entry), \
                    mock.patch.object(module_texts.subprocess, 'run', return_value=mock.Mock(stdout=json.dumps(graphics_only()))):
                failed = module_texts.inventory_or_failure(project, [], {})
                self.assertEqual(['inventory_failed'], [item['kind'] for item in module_texts.blocking_errors(failed)])

    def test_embedded_text_kinds_are_attached_or_independent(self):
        kinds = lambda inventory: [item['kind'] for item in module_texts.blocking_errors(inventory)]
        self.assertEqual(['undeclared_embedded_text'], kinds(embedded(kind='independent', ownership_allowed=False)))
        self.assertEqual([], kinds(embedded(kind='independent', ownership_allowed=True)))
        self.assertEqual([], kinds(embedded(kind='attached', ownership_allowed=True)))
        for kind in ('independant', 'attatched', None):
            for allowed in (False, True):
                with self.subTest(kind=kind, allowed=allowed):
                    self.assertEqual(['invalid_text_kind'], kinds(embedded(kind=kind, ownership_allowed=allowed)))
        with self.assertRaisesRegex(ValueError, 'attached or independent'):
            module_texts.confirmation(embedded(kind='attatched', ownership_allowed=True), ['S01'])

    def test_collection_failures_carry_the_tool_message_and_block(self):
        long = 'x' * 6000
        failure = subprocess.CalledProcessError(1, ['node'], output='', stderr='Canvas module requires a registered texts() ' + long)
        with mock.patch.object(module_texts.subprocess, 'run', side_effect=failure):
            with self.assertRaisesRegex(ValueError, 'Canvas module requires') as raised:
                module_texts.collect(Path('/nonexistent'), [], {})
            result = module_texts.inventory_or_failure(Path('/nonexistent'), [], {})
        self.assertLess(len(str(raised.exception)), 4100)
        errors = module_texts.blocking_errors(result)
        self.assertEqual(['inventory_failed'], [item['kind'] for item in errors])
        self.assertLessEqual(len(errors[0]['detail']), 4000)
        with mock.patch.object(module_texts.subprocess, 'run', side_effect=subprocess.TimeoutExpired(['node'], 120, stderr=b'')):
            self.assertIn('timed out', module_texts.inventory_or_failure(Path('/x'), [], {})['failure'])

    def test_blocking_errors_cover_every_acceptance_refusal(self):
        missing = embedded(font_coverage=False, missing_characters=[{'char': '龘', 'codepoint': 'U+9F98', 'reason': 'cmap_missing'}])
        self.assertEqual([{'scene': 'S01', 'asset': 'project', 'id': 'title', 'kind': 'font_glyph_missing',
                           'missing_characters': [{'char': '龘', 'codepoint': 'U+9F98', 'reason': 'cmap_missing'}]}],
                         module_texts.blocking_errors(missing))
        dom = {**graphics_only(), 'dom_fonts': {'coverage': False, 'missing': [{'char': 'A', 'codepoint': 'U+0041'}]}}
        self.assertEqual(['dom_font_coverage'], [item['kind'] for item in module_texts.blocking_errors(dom)])
        undeclared = embedded(kind='independent', ownership_allowed=False)
        self.assertEqual(['undeclared_embedded_text'], [item['kind'] for item in module_texts.blocking_errors(undeclared)])
        self.assertEqual(['inventory_incomplete'], [item['kind'] for item in module_texts.blocking_errors({'complete': False})])
        self.assertEqual([], module_texts.blocking_errors(graphics_only()))
        for value, message in ((missing, 'font closure'), (undeclared, 'declaration'), (dom, 'text/caption')):
            with self.subTest(message=message), self.assertRaisesRegex(ValueError, message):
                module_texts.confirmation(value, ['S01'])

    def test_project_canvas_text_needs_no_asset_but_independent_embedded_is_refused(self):
        project = self.project({'index.html': CANVAS})
        raw = {'schema_version': 1, 'complete': True, 'items': [
            {'id': 'a', 'scene': 'S01', 'asset': 'project', 'kind': 'attached', 'embedded': True, 'text': 'A', 'start': 0, 'end': 1, 'font_coverage': True},
            {'id': 'b', 'scene': 'S01', 'asset': 'project', 'kind': 'independent', 'embedded': True, 'text': 'B', 'start': 0, 'end': 1, 'font_coverage': True}]}
        done = subprocess.CompletedProcess([], 0, stdout=json.dumps(raw), stderr='')
        with mock.patch.object(module_texts.subprocess, 'run', return_value=done):
            result = module_texts.collect(project, [], {})
        self.assertEqual([True, False], [item['ownership_allowed'] for item in result['items']])
        raw['items'][0]['asset'] = 'unknown-asset'
        done = subprocess.CompletedProcess([], 0, stdout=json.dumps(raw), stderr='')
        with mock.patch.object(module_texts.subprocess, 'run', return_value=done), \
                self.assertRaisesRegex(ValueError, 'one installed asset'):
            module_texts.collect(project, [], {})

    def test_rollback_guard_reads_the_snapshot_not_the_id(self):
        canvas = self.project({'index.html': CANVAS})
        plain = self.project({'index.html': '<p>x</p>'})
        locked = self.project({'index.html': CANVAS, 'COMPONENT_LOCK.json': json.dumps({'components': [{'asset_kind': 'module'}]})})
        self.assertIn('module_texts_version 2', module_texts.rollback_accept_guard({'module_texts_version': 2}, plain))
        self.assertIn('module_texts_version 3', module_texts.rollback_accept_guard({'module_texts_version': 3}, plain))
        for metadata in ({'module_texts_version': 1}, {}):
            self.assertIn('canvas', module_texts.rollback_accept_guard(metadata, canvas))
            self.assertIsNone(module_texts.rollback_accept_guard(metadata, plain))
            self.assertIsNone(module_texts.rollback_accept_guard(metadata, locked))
        self.assertIsNone(module_texts.rollback_accept_guard({'module_texts_version': 1, 'module_texts_rules': 2}, canvas))

    def test_rollback_block_is_self_contained_and_appends_to_the_baseline(self):
        source = (REPO / '.studio/module_texts.py').read_text()
        begin, end = '# --- rollback guard: begin ---', '# --- rollback guard: end ---'
        self.assertEqual(1, source.count(begin))
        block = source[source.index(begin):source.index(end) + len(end)]
        namespace = {}
        exec(compile(block, 'rollback-block', 'exec'), namespace)
        self.assertIsNone(namespace['rollback_accept_guard']({}, self.project({'a.html': '<p>'})))


class DraftFixture(unittest.TestCase):
    """The v3.7.0 CLI fixture without its tests; only the browser inventory is replaced."""
    run_cli = v370.V370CliTest.run_cli
    update = v370.V370CliTest.update
    call = v370.V370CliTest.call

    def setUp(self):
        v370.V370CliTest.setUp(self)
        self.composition = self.project / 'compositions/S01.html'
        self.inventory = mock.patch.object(module_texts, 'collect', side_effect=lambda *args: deepcopy(self.collected))
        self.collected = embedded()
        self.inventory.start()

    def main(self, *args, env=None):
        output, errors = io.StringIO(), io.StringIO()
        with mock.patch.dict(os.environ, env or {}), redirect_stdout(output), redirect_stderr(errors):
            code = cli.main([*self.scope, *args], root=self.root)
        return code, output.getvalue(), errors.getvalue()

    def canvas(self, on=True):
        text = self.composition.read_text().replace(CANVAS, '')
        self.composition.write_text(text + (CANVAS if on else ''))

    def font_lock(self):
        """A real frozen card-font lock in both the Variant and the project."""
        state = cli.read_json(self.variant / 'variant.yaml')
        lock = deepcopy(state['appearance_lock'])
        blobs = {'path': b'synthetic font bytes', 'license': b'synthetic license'}
        sha = {key: hashlib.sha256(value).hexdigest() for key, value in blobs.items()}
        font = {'family': 'CardFont', 'style': 'normal', 'weight': 400,
                'path': f"runtime/card-fonts/{sha['path']}.ttf", 'license': f"runtime/card-fonts/{sha['license']}.txt",
                'path_source': 'fonts/card.ttf', 'license_source': 'fonts/OFL.txt',
                'path_sha256': sha['path'], 'license_sha256': sha['license']}
        for key, value in blobs.items():
            (self.project / font[key]).parent.mkdir(parents=True, exist_ok=True)
            (self.project / font[key]).write_bytes(value)
        lock['card_fonts'] = {'card': 'fixture-card', 'fonts': [font]}
        lock['sha256'] = appearance.digest({key: value for key, value in lock.items() if key != 'sha256'})
        state['appearance_lock'] = lock
        cli.write_variant(self.variant, state)
        (self.project / 'appearance-lock.json').write_text(json.dumps(lock))

    def register(self):
        return self.call('preview', 'register')

    def open(self, draft):
        self.call('preview', 'open', draft, '--hyperframes-cli', str(self.cli_path), '--no-open')

    def metadata(self, draft):
        return cli.preview_metadata(self.variant / 'previews' / draft)

    def legacy(self, draft, *, inventory):
        """Rewrite a Draft to what the previous tool registered: version 1, no rules, no canvas inventory."""
        preview = self.variant / 'previews' / draft
        path = preview / 'preview.md'
        metadata = cli.read_frontmatter(path)
        metadata['module_texts_version'] = 1
        metadata.pop('module_texts_rules', None)
        if not inventory:
            for key in ('module_texts_sha256', 'embedded_text_scenes'):
                metadata.pop(key, None)
            (preview / 'module-texts.json').unlink(missing_ok=True)
        path.write_text('---\n' + json.dumps(metadata) + '\n---\n' + cli.document_body(path))

    def variant_bytes(self):
        return {path.relative_to(self.variant).as_posix(): path.read_bytes()
                for path in sorted(self.variant.rglob('*')) if path.is_file()}

    def locks(self):
        """The CLI creates missing operation locks before any handler; put them in the baseline."""
        for path in (self.variant / '.runtime/operation.lock', self.variant.parent.parent / '.runtime/operation.lock'):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch()


class DraftTextRulesCliTest(DraftFixture):
    def test_only_canvas_alone_writes_version_2_and_versions_join_the_dedupe_key(self):
        plain = self.register()
        self.assertEqual((1, 2), (self.metadata(plain)['module_texts_version'], self.metadata(plain)['module_texts_rules']))
        self.assertNotIn('module_texts_sha256', self.metadata(plain))
        self.assertEqual(plain, self.register())
        with mock.patch.object(module_texts, 'texts_version', return_value=2):
            self.assertNotEqual(plain, self.register())
        self.canvas()
        canvas = self.register()
        self.assertEqual(2, self.metadata(canvas)['module_texts_version'])
        self.assertEqual(['S01'], self.metadata(canvas)['embedded_text_scenes'])
        self.assertEqual(canvas, self.register())
        self.legacy(canvas, inventory=True)
        self.assertNotEqual(canvas, self.register(), 'a Draft without the new rules is never reused')
        self.font_lock()
        locked = self.register()
        self.assertEqual(1, self.metadata(locked)['module_texts_version'], 'a font lock keeps version 1 even with a canvas')

    def test_v1_and_v2_drafts_require_scene_confirmation_and_unknown_versions_fail(self):
        self.canvas()
        v2 = self.register()
        self.open(v2)
        with self.assertRaisesRegex(cli.HarnessError, 'per Scene'):
            self.call('preview', 'accept', v2)
        self.font_lock()
        v1 = self.register()
        self.assertEqual(1, self.metadata(v1)['module_texts_version'])
        self.open(v1)
        with self.assertRaisesRegex(cli.HarnessError, 'per Scene'):
            self.call('preview', 'accept', v1)
        self.call('preview', 'accept', v1, '--confirm-embedded', 'S01')
        path = self.variant / 'previews' / v1 / 'preview.md'
        metadata = cli.read_frontmatter(path)
        metadata['module_texts_version'] = 3
        path.write_text('---\n' + json.dumps(metadata) + '\n---\n' + cli.document_body(path))
        with self.assertRaisesRegex(cli.HarnessError, 'Unsupported module_texts_version 3'):
            self.call('preview', 'accept', v1, '--confirm-embedded', 'S01')

    def test_pre_upgrade_font_lock_draft_must_be_registered_again(self):
        self.font_lock()
        self.canvas()
        old = self.register()
        self.legacy(old, inventory=True)
        self.open(old)
        before = (self.variant / 'variant.yaml').read_bytes()
        with self.assertRaisesRegex(cli.HarnessError, 'register this Draft again'):
            self.call('preview', 'accept', old, '--confirm-embedded', 'S01')
        self.assertEqual(before, (self.variant / 'variant.yaml').read_bytes())
        ambiguous = {'char': 'A', 'codepoint': 'U+0041', 'reason': 'ambiguous_font_provenance'}
        self.collected = embedded(font_coverage=False, missing_characters=[ambiguous])
        new = self.register()
        self.assertNotEqual(old, new)
        inventory = cli.read_json(self.variant / 'previews' / new / 'module-texts.json')
        self.assertEqual([ambiguous], module_texts.blocking_errors(inventory)[0]['missing_characters'])

    def test_pre_upgrade_canvas_draft_is_refused_on_both_entries_until_registered_again(self):
        self.canvas()
        old = self.register()
        self.legacy(old, inventory=False)
        self.open(old)
        self.locks()
        sha = self.metadata(old)['snapshot_sha256']
        before = self.variant_bytes()
        for args in (('preview', 'accept', old), ('workflow', 'advance', 'draft', '--draft', old, '--sha256', sha)):
            with self.subTest(args=args):
                code, _, errors = self.main(*args)
                self.assertEqual(2, code)
                self.assertIn('register this Draft again', errors)
                self.assertEqual(before, self.variant_bytes())
        new = self.register()
        self.assertNotEqual(old, new)
        self.assertEqual(2, self.metadata(new)['module_texts_version'])
        self.open(new)
        with self.assertRaisesRegex(cli.HarnessError, 'per Scene'):
            self.call('preview', 'accept', new)
        self.call('preview', 'accept', new, '--confirm-embedded', 'S01')
        self.assertEqual(new, cli.read_json(self.variant / 'variant.yaml')['accepted_preview'])

    def test_versions_are_checked_before_the_legacy_branch(self):
        draft = self.register()
        self.open(draft)
        path = self.variant / 'previews' / draft / 'preview.md'
        original = path.read_text()
        for change, message in (({'module_texts_version': 3, 'module_texts_rules': None}, 'Unsupported module_texts_version 3'),
                                ({'module_texts_version': 2, 'module_texts_rules': None}, 'Unsupported module_texts_version 2'),
                                ({'module_texts_version': None, 'module_texts_rules': 2}, 'Unsupported module_texts_version None'),
                                ({'module_texts_version': 1, 'module_texts_rules': 3}, 'Unsupported module_texts_rules 3')):
            with self.subTest(change=change):
                metadata = cli.read_frontmatter(path)
                metadata.update(change)
                metadata = {key: value for key, value in metadata.items() if value is not None or key == 'module_texts_version'}
                if change['module_texts_version'] is None:
                    metadata.pop('module_texts_version')
                path.write_text('---\n' + json.dumps(metadata) + '\n---\n' + cli.document_body(path))
                with self.assertRaisesRegex(cli.HarnessError, message):
                    self.call('preview', 'accept', draft)
                path.write_text(original)

    def test_both_entries_check_the_frozen_preview_files(self):
        draft = self.register()
        self.open(draft)
        self.locks()
        sha = self.metadata(draft)['snapshot_sha256']
        projection = self.variant / 'previews' / draft / 'visual-plan.json'
        self.assertTrue(projection.is_file())
        projection.write_text(json.dumps({**json.loads(projection.read_text()), 'id': 'draft-v999'}))
        before = self.variant_bytes()
        for args in (('preview', 'accept', draft), ('workflow', 'advance', 'draft', '--draft', draft, '--sha256', sha)):
            with self.subTest(entry=args[0]):
                code, _, errors = self.main(*args)
                self.assertEqual(2, code)
                self.assertIn('Visual Plan projection changed', errors)
                self.assertEqual(before, self.variant_bytes())

    def test_pre_upgrade_draft_without_locks_or_canvas_is_still_accepted(self):
        old = self.register()
        self.legacy(old, inventory=False)
        self.open(old)
        self.call('preview', 'accept', old)
        self.assertEqual(old, cli.read_json(self.variant / 'variant.yaml')['accepted_preview'])

    def test_workflow_receipts(self):
        shown = json.loads(self.main('workflow', 'show', '--json')[1])
        self.assertEqual(cli.read_json(self.variant / 'variant.yaml')['status'], shown['variant_state']['status'])
        script = cli.input_path(self.variant, 'SCRIPT.md')
        first = json.loads(self.main('workflow', 'advance', 'script', '--sha256', cli.file_sha256(script), '--json')[1])
        again = json.loads(self.main('workflow', 'advance', 'script', '--sha256', cli.file_sha256(script), '--json')[1])
        self.assertEqual(('advanced', True, 'confirmed'), (first['status'], first['confirmed'], first['detail']))
        self.assertEqual(('unchanged', True, 'already_confirmed'), (again['status'], again['confirmed'], again['detail']))
        code, _, errors = self.main('workflow', 'advance', 'script', '--sha256', cli.file_sha256(script), '--confirm-embedded', 'S01')
        self.assertEqual(2, code)
        self.assertIn('only valid for workflow advance draft', errors)

        self.canvas()
        draft = self.register()
        self.open(draft)
        self.locks()
        sha = self.metadata(draft)['snapshot_sha256']
        advance = ('workflow', 'advance', 'draft', '--draft', draft, '--sha256', sha, '--json')
        before = self.variant_bytes()
        code, _, errors = self.main(*advance)
        self.assertEqual((2, before), (code, self.variant_bytes()))
        self.assertIn('per Scene', errors)
        code, output, _ = self.main(*advance, '--confirm-embedded', 'S01')
        self.assertEqual(0, code)
        self.assertEqual({'stage': 'draft', 'draft': draft, 'sha256': sha, 'status': 'advanced', 'confirmed': True,
                          'detail': 'confirmed'}, json.loads(output))
        accepted = self.variant_bytes()
        for extra in (('--confirm-embedded', 'S01'), ()):
            with self.subTest(extra=extra):
                code, output, _ = self.main(*advance, *extra)
                self.assertEqual(0, code)
                self.assertEqual(('unchanged', 'already_confirmed'), (json.loads(output)['status'], json.loads(output)['detail']))
                self.assertEqual(accepted, self.variant_bytes())
        receipt = self.variant / 'previews' / draft / 'embedded-text-acceptance.json'
        original = receipt.read_bytes()
        for change in ({'snapshot_sha256': '0' * 64}, {'module_texts_sha256': '0' * 64}, {'scenes': [{'scene': 'S02', 'confirmed': True}]},
                       {'scenes': [{'scene': 'S01', 'confirmed': False}]}, {'scenes': [{'scene': 'S01'}]}):
            with self.subTest(change=change):
                receipt.write_text(json.dumps({**json.loads(original), **change}))
                state = (self.variant / 'variant.yaml').read_bytes()
                self.assertEqual(2, self.main(*advance)[0])
                self.assertEqual(state, (self.variant / 'variant.yaml').read_bytes())
        receipt.write_bytes(original)
        text = script.read_text()
        script.write_text(text + '\nchanged after acceptance\n')
        state = (self.variant / 'variant.yaml').read_bytes()
        self.assertEqual(2, self.main(*advance, '--confirm-embedded', 'S01')[0])
        self.assertEqual(state, (self.variant / 'variant.yaml').read_bytes())
        script.write_text(text)

    def test_replaced_draft_media_fails_on_retry_without_writing(self):
        movie = self.root / 'imported.mp4'
        movie.write_bytes(b'synthetic import fixture, not a rendered video')
        draft = self.call('preview', 'register', str(movie))
        sha = self.metadata(draft)['snapshot_sha256']
        advance = ('workflow', 'advance', 'draft', '--draft', draft, '--sha256', sha, '--json')
        self.assertEqual(0, self.main(*advance)[0])
        (self.variant / 'previews' / draft / 'draft.mp4').write_bytes(b'replaced bytes')
        state = (self.variant / 'variant.yaml').read_bytes()
        code, _, errors = self.main(*advance)
        self.assertEqual(2, code)
        self.assertIn('Draft media changed', errors)
        self.assertEqual(state, (self.variant / 'variant.yaml').read_bytes())

    def test_review_refuses_both_acceptance_entries_before_writing(self):
        self.canvas()
        draft = self.register()
        self.open(draft)
        self.locks()
        sha = self.metadata(draft)['snapshot_sha256']
        (self.root / '.runtime').mkdir(exist_ok=True)
        (self.root / '.runtime/review.json').write_text(json.dumps({'review_id': self.root.name, 'mode': 'review'}))
        env = {'HYPERFRAMES_AI_REVIEW': '1',
               'HYPERFRAMES_AI_RESOLVED_CONFIG': json.dumps({'review': True, 'work_root': str(self.root.resolve())})}
        before = self.variant_bytes()
        for args in (('preview', 'accept', draft, '--confirm-embedded', 'S01'),
                     ('workflow', 'advance', 'draft', '--draft', draft, '--sha256', sha, '--confirm-embedded', 'S01')):
            with self.subTest(args=args):
                code, _, errors = self.main(*args, env=env)
                self.assertEqual(2, code)
                self.assertIn('Review forbids production acceptance', errors)
                self.assertEqual(before, self.variant_bytes())
        self.assertFalse((self.variant / 'previews' / draft / 'embedded-text-acceptance.json').exists())


class TextCheckEntriesTest(unittest.TestCase):
    """text check and preview diagnose report the same blocking errors from one inventory."""
    invoke = diagnose_fixture.VisualDiagnosticsCliTests.invoke
    new_work = diagnose_fixture.VisualDiagnosticsCliTests.new_work
    update_frontmatter = staticmethod(diagnose_fixture.VisualDiagnosticsCliTests.update_frontmatter)
    tearDown = diagnose_fixture.VisualDiagnosticsCliTests.tearDown
    bind = diagnose_fixture.VisualDiagnosticsCliTests.bind
    diagnose = diagnose_fixture.VisualDiagnosticsCliTests.diagnose

    def setUp(self):
        diagnose_fixture.VisualDiagnosticsCliTests.setUp(self)
        (self.project / 'index.html').write_text((self.project / 'index.html').read_text() + CANVAS, encoding='utf-8')

    def check(self, *extra):
        output, errors = io.StringIO(), io.StringIO()
        with redirect_stdout(output), redirect_stderr(errors):
            code = cli.main(['--work', self.work_id, '--variant', 'main', 'text', 'check', *extra], root=self.root)
        return code, output.getvalue(), errors.getvalue()

    def both(self, collected):
        with mock.patch.object(module_texts, 'collect', side_effect=collected):
            code, output, errors = self.check('--json')
            report = json.loads(self.diagnose())
        return code, json.loads(output), errors, report['module_texts']['blocking_errors']

    def test_damaged_lock_missing_glyphs_and_graphics_only_canvas(self):
        for damaged in (b'{damaged', b'{"ok": "\xff\xfe"}'):
            with self.subTest(damaged=damaged):
                (self.project / 'appearance-lock.json').write_bytes(damaged)
                code, result, errors, diagnosed = self.both(lambda *args: self.fail('collect must not run'))
                self.assertEqual(2, code)
                self.assertIn('text check found 1 blocking errors', errors)
                self.assertEqual(['inventory_failed'], [item['kind'] for item in result['blocking_errors']])
                self.assertEqual(result['blocking_errors'], diagnosed)
        (self.project / 'appearance-lock.json').unlink()
        missing = [{'char': '龘', 'codepoint': 'U+9F98', 'reason': 'cmap_missing'}]
        code, result, _, diagnosed = self.both(lambda *args: embedded(font_coverage=False, missing_characters=missing))
        self.assertEqual(2, code)
        self.assertEqual(missing, result['blocking_errors'][0]['missing_characters'])
        self.assertEqual(result['blocking_errors'], diagnosed)
        code, result, _, diagnosed = self.both(lambda *args: graphics_only())
        self.assertEqual((0, True, [], []), (code, result['ok'], result['blocking_errors'], diagnosed))
        self.assertEqual({'ok', 'target', 'blocking_errors', 'items_count'}, set(result))

    def test_scene_sample_plan_checks_only_its_scenes(self):
        self.plan.write_text(self.plan.read_text(encoding='utf-8')
                             + '## S02\n### I02\n**来源：** SCRIPT.md#P001\n```screen\n其他场景\n```\n', encoding='utf-8')
        diagnose_fixture.VisualDiagnosticsCliTests.freeze(self, '--purpose', 'plan', '--scope', 'scene', '--scene', 'S01')
        seen = []
        with mock.patch.object(module_texts, 'collect', side_effect=lambda project, scenes, lock: seen.append(scenes) or graphics_only()):
            code, output, errors = self.check('--target', 'plan-v001', '--json')
            report = json.loads(self.diagnose('plan-v001'))
        self.assertEqual(0, code, errors)
        self.assertEqual([], json.loads(output)['blocking_errors'])
        self.assertEqual([], report['module_texts']['blocking_errors'])
        self.assertEqual([['S01'], ['S01']], [[scene['id'] for scene in scenes] for scenes in seen])

    def test_text_check_writes_no_report_or_lock_files(self):
        missing = [{'char': '龘', 'codepoint': 'U+9F98', 'reason': 'cmap_missing'}]
        large = embedded(font_coverage=False, missing_characters=missing)
        large['items'] = [{**large['items'][0], 'id': f'title-{index}'} for index in range(40)]
        before = {path for path in self.root.rglob('*')}
        for extra in (('--json',), ()):
            with self.subTest(extra=extra), mock.patch.object(module_texts, 'collect', return_value=large):
                code, output, _ = self.check(*extra)
                self.assertEqual(2, code)
                self.assertGreater(len(output), 2000)
                self.assertEqual((40, 40), (json.loads(output)['items_count'], len(json.loads(output)['blocking_errors'])),
                                 'the full result is printed with or without --json')
        created = {path for path in self.root.rglob('*')} - before
        self.assertEqual(set(), created)



@unittest.skipUnless(os.environ.get('MODULE_TEXTS_BROWSER') == '1',
                     'real-browser entry check; run through tests/local-font-inventory-browser.mjs')
class TextCheckEntriesBrowserTest(unittest.TestCase):
    """With the real collector, text check and preview diagnose list the same blocking errors."""
    invoke = diagnose_fixture.VisualDiagnosticsCliTests.invoke
    new_work = diagnose_fixture.VisualDiagnosticsCliTests.new_work
    update_frontmatter = staticmethod(diagnose_fixture.VisualDiagnosticsCliTests.update_frontmatter)
    tearDown = diagnose_fixture.VisualDiagnosticsCliTests.tearDown
    bind = diagnose_fixture.VisualDiagnosticsCliTests.bind
    diagnose = diagnose_fixture.VisualDiagnosticsCliTests.diagnose
    check = TextCheckEntriesTest.check

    def setUp(self):
        diagnose_fixture.VisualDiagnosticsCliTests.setUp(self)
        shutil.copyfile(os.environ['TEST_FONT'], self.project / 'local.ttf')
        # The collector runs on the real runtime, so the pinned session names it too (Studio itself stays mocked).
        self.cli = Path(os.environ['HYPERFRAMES_CLI'])
        self.bind('current', self.project)

    def page(self, text):
        item = {'scene': 'S01', 'asset': 'project', 'id': 'title', 'kind': 'attached', 'text': text,
                'start': 0, 'end': 2, 'embedded': True, 'font_family': 'LocalFace'}
        (self.project / 'index.html').write_text(
            '<!doctype html><meta charset="utf-8"><style>@font-face{font-family:LocalFace;src:url(local.ttf)}</style>'
            '<section id="S01" data-hf-layer="text" data-start="0" data-duration="4">' + diagnose_fixture.COPY + '</section>'
            '<canvas width="400" height="200"></canvas><script>'
            f'const item={json.dumps(item, ensure_ascii=False)};const pen=document.querySelector("canvas").getContext("2d");'
            'window.__hfTextSources=new Set([()=>[{...item}]]);window.__example={ready:document.fonts.load("32px LocalFace")};'
            'addEventListener("hf-seek",()=>{pen.clearRect(0,0,400,200);pen.font="32px LocalFace";pen.fillText(item.text,5,45);});'
            '</script>', encoding='utf-8')

    def both(self):
        code, output, errors = self.check('--json')
        report = json.loads(self.diagnose())
        return code, json.loads(output), errors, report['module_texts']['blocking_errors']

    def test_same_blocking_errors_from_both_entries(self):
        self.page('Local ASCII 123')
        code, result, errors, diagnosed = self.both()
        self.assertEqual((0, [], []), (code, result['blocking_errors'], diagnosed), errors)
        self.assertEqual(1, result['items_count'])
        self.page('Missing 龘')
        code, result, errors, diagnosed = self.both()
        self.assertEqual(2, code, errors)
        self.assertEqual(['font_glyph_missing'], [item['kind'] for item in result['blocking_errors']])
        self.assertEqual(['U+9F98'], [item['codepoint'] for item in result['blocking_errors'][0]['missing_characters']])
        self.assertEqual(result['blocking_errors'], diagnosed)
        (self.project / 'appearance-lock.json').write_text('{damaged')
        code, result, errors, diagnosed = self.both()
        self.assertEqual(2, code)
        self.assertEqual(['inventory_failed'], [item['kind'] for item in result['blocking_errors']])
        self.assertEqual(result['blocking_errors'], diagnosed)

class RollbackScanTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp = Path(temp.name)
        self.root = self.temp / 'tool'
        (self.root / '.studio').mkdir(parents=True)
        self.store = self.root
        patcher = mock.patch.dict(os.environ, {'HYPERFRAMES_AI_WORK_ROOT': '', 'HYPERFRAMES_AI_CONFIG': '',
                                               'HYPERFRAMES_AI_RESOLVED_CONFIG': '', 'HYPERFRAMES_AI_ASSET_CONFIG': ''})
        patcher.start()
        self.addCleanup(patcher.stop)
        for name in ('HYPERFRAMES_AI_WORK_ROOT', 'HYPERFRAMES_AI_CONFIG', 'HYPERFRAMES_AI_RESOLVED_CONFIG', 'HYPERFRAMES_AI_ASSET_CONFIG'):
            os.environ.pop(name)

    def scan(self, config=None):
        return visual_plan.rollback_scan(self.root, {} if config is None else config)

    def variant(self, store=None, state=None, name='main'):
        variant = (store or self.store) / 'works' / 'fixture' / 'W1' / 'variants' / name
        variant.mkdir(parents=True)
        (variant / 'variant.yaml').write_text(json.dumps(state or {'status': 'active'}))
        return variant

    def draft(self, variant, identity='draft-v001', metadata=None, plan=None, files=None):
        preview = variant / 'previews' / identity
        (preview / 'source-snapshot').mkdir(parents=True)
        (preview / 'preview.md').write_text('---\n' + json.dumps(metadata or {'module_texts_version': 1, 'module_texts_rules': 2}) + '\n---\n')
        if plan is not None:
            (preview / 'ANIMATION_PLAN.md').write_text(plan)
        for name, text in (files or {'index.html': '<p>x</p>'}).items():
            (preview / 'source-snapshot' / name).write_text(text)
        return preview

    def card(self, directory, capabilities=None, **fields):
        card = designs._skeleton(directory.name, 'design')
        if capabilities:
            card['capabilities'].update(capabilities)
        card.update(fields)
        directory.mkdir(parents=True)
        (directory / 'design.json').write_text(json.dumps(card))
        return directory / 'design.json'

    def hits(self, result):
        return {kind: len(result[kind]) for kind in (*visual_plan.ROLLBACK_KINDS, 'errors') if result[kind]}

    PLAN = '---\n{"plan_format":"3.7.0"}\n---\n## S01\n| 例外 | P001 | P002「好」#2 | pause | 停顿 |\n'

    def test_anchor_queries_list_json_and_short_forms(self):
        plan = (self.PLAN + '| {"anchor":"P003","token":"词"} | 2 | #a | 出现 |\n| 普通词#2 | 3 | #b | 变化 |\n'
                '## 分镜表\n| 段 | cue | 看到 | 任务 | | | |\n| S01·A1 | P004「起」 | a | b | | | |\n')
        found = visual_plan.anchor_queries(plan)
        self.assertEqual([('start_cue', {'anchor': 'P001'}), ('end_cue', {'anchor': 'P002', 'token': '好', 'nth': 2}),
                          ('event', {'anchor': 'P003', 'token': '词'}), ('segment', {'anchor': 'P004', 'token': '起'})],
                         [(item['column'], item['query']) for item in found])
        self.assertEqual([], visual_plan.anchor_queries('---\n{"plan_format":"3.7.0"}\n---\n## S01\n| 普通词 | 2 | #a | b |\n'))

    def test_each_category_alone_means_phase_b(self):
        # 1: only a historical Draft snapshot Plan uses an anchor.
        variant = self.variant()
        self.draft(variant, plan=self.PLAN)
        result = self.scan()
        self.assertEqual(({'anchor': 2}, 'B'), (self.hits(result), result['phase']))
        self.assertEqual(('W1', 'main', 'draft-v001'), tuple(result['anchor'][0][key] for key in ('work', 'variant', 'draft')))
        shutil.rmtree(self.root / 'works')
        # 2: only a frozen card copy declares storyboard.
        variant = self.variant(state={'design_files': {'path': 'vendor/designs/abc'}})
        self.card(variant / 'vendor/designs/abc/card', {'storyboard': {'enabled': True}})
        self.assertEqual({'new_card_fields': 1}, self.hits(self.scan()))
        shutil.rmtree(self.root / 'works')
        # 3 and 4: one v2 Draft; one Draft with generated covers.
        self.draft(self.variant(), metadata={'module_texts_version': 2, 'module_texts_rules': 2})
        self.assertEqual({'module_texts_v2': 1}, self.hits(self.scan()))
        shutil.rmtree(self.root / 'works')
        self.draft(self.variant(), metadata={'module_texts_version': 1, 'module_texts_rules': 2,
                                             'generated_covers': [{'file': 'cover.png'}]})
        self.assertEqual({'generated_covers': 1}, self.hits(self.scan()))
        shutil.rmtree(self.root / 'works')
        # A damaged registered Plan is a read error.
        self.draft(self.variant(), plan='---\n{broken\n---\n')
        result = self.scan()
        self.assertEqual(({'errors': 1}, 'B'), (self.hits(result), result['phase']))

    def test_scan_final_promotion_and_both_pending_receipts(self):
        variant = self.variant()
        runtime = variant / '.runtime'
        journal = runtime / 'final-promotion'
        journal.mkdir(parents=True)
        (journal / 'prepared.json').write_text(json.dumps({'schema_version': 2}))
        (runtime / 'finalize.json').write_text(json.dumps({'state': 'promoted', 'package': {}}))
        (runtime / 'final-package.json').write_text(json.dumps({'export_pending': {'source': 'reindex'}}))
        report = self.scan()
        self.assertEqual(({'final_promotion': 3}, 'B'), (self.hits(report), report['phase']))
        (journal / 'prepared.json').unlink()
        (runtime / 'finalize.json').write_text(json.dumps({'state': 'complete', 'package': {}}))
        (runtime / 'final-package.json').write_text(json.dumps({'schema_version': 1}))
        self.assertEqual('A', self.scan()['phase'])

    def test_scan_cover_mode_in_card_declaration_work_and_control_plane(self):
        cards = self.temp / 'cards'
        declaration = self.card(cards / 'fixture-card', fields=['cover.mode'])
        variant = self.variant()
        work_doc = variant.parent.parent / 'WORK.md'
        override = {'overrides': {'cover': {'mode': 'generated'}}}
        work_doc.write_text('---\n' + json.dumps(override) + '\n---\n')
        account = self.root / '.studio/.runtime/control-plane/account/fixture.json'
        account.parent.mkdir(parents=True)
        account.write_text(json.dumps(override))
        report = self.scan({'design_root': str(cards)})
        self.assertEqual('B', report['phase'])
        self.assertEqual({str(declaration), str(work_doc), str(account)},
                         {item['path'] for item in report['generated_covers']})

    def test_scan_rejects_linked_parents_and_unfiltered_old_archive_documents(self):
        variant = self.variant()
        archive = self.root / 'works/archive/2026-01/fixture'
        archive.mkdir(parents=True)
        (archive / 'WORK.md').symlink_to(self.temp / 'absent')
        target = self.temp / 'outside'
        target.mkdir()
        runtime = variant / '.runtime'
        runtime.symlink_to(target, target_is_directory=True)
        report = self.scan()
        self.assertEqual('B', report['phase'])
        self.assertEqual({str(archive / 'WORK.md'), str(runtime)}, {item['path'] for item in report['errors']})
        runtime.unlink()
        runtime.mkdir()
        (runtime / 'final-promotion').symlink_to(target, target_is_directory=True)
        self.assertIn(str(runtime / 'final-promotion'), {item['path'] for item in self.scan()['errors']})

    @unittest.skipIf(hasattr(os, 'geteuid') and os.geteuid() == 0, 'permissions do not stop root')
    def test_unreadable_directories_are_errors_not_crashes(self):
        variant = self.variant()
        self.draft(variant)
        previews = variant / 'previews'
        previews.chmod(0)
        self.addCleanup(previews.chmod, 0o755)
        result = self.scan()
        self.assertEqual(({'errors': 1}, 'B'), (self.hits(result), result['phase']))
        self.assertEqual(str(previews), result['errors'][0]['path'])
        previews.chmod(0o755)
        variants = variant.parent
        variants.chmod(0)
        self.addCleanup(variants.chmod, 0o755)
        result = self.scan()
        self.assertEqual(({'errors': 1}, 'B'), (self.hits(result), result['phase']))
        variants.chmod(0o755)
        cards = self.temp / 'cards'
        self.card(cards / 'unused', {'storyboard': {'enabled': True}, 'checks': ['director']})
        cards.chmod(0)
        self.addCleanup(cards.chmod, 0o755)
        result = self.scan({'design_root': str(cards)})
        self.assertEqual('B', result['phase'])
        self.assertTrue(result['errors'], 'an unreadable card root is reported')

    def test_damaged_lock_in_a_legacy_canvas_draft_is_an_error(self):
        header = {'schema_version': 2, 'algorithm': 'component-package-sha256-v1'}
        for lock in ('{"components": [', '{}', json.dumps(header), json.dumps({**header, 'components': None})):
            with self.subTest(lock=lock):
                self.draft(self.variant(), metadata={'module_texts_version': 1},
                           files={'index.html': CANVAS, 'COMPONENT_LOCK.json': lock})
                result = self.scan()
                self.assertEqual(({'errors': 1}, 'B'), (self.hits(result), result['phase']))
                shutil.rmtree(self.root / 'works')
        self.draft(self.variant(), metadata={'module_texts_version': 1},
                   files={'index.html': CANVAS, 'COMPONENT_LOCK.json': json.dumps({**header, 'components': []})})
        self.assertEqual({'legacy_canvas_drafts': 1}, self.hits(self.scan()), 'a valid empty lock leaves the canvas as the only reason')

    def test_malformed_records_are_errors_not_phase_a(self):
        variant = self.variant()
        (variant / 'variant.yaml').write_text('null')
        result = self.scan()
        self.assertEqual(({'errors': 1}, 'B'), (self.hits(result), result['phase']))
        shutil.rmtree(self.root / 'works')
        preview = self.draft(self.variant())
        (preview / 'preview.md').write_bytes(b'---\n{"module_texts_version": 1, "note": "\xff\xfe"}\n---\n')
        result = self.scan()
        self.assertEqual(({'errors': 1}, 'B'), (self.hits(result), result['phase']))
        (preview / 'preview.md').write_text('---\nnull\n---\n')
        result = self.scan()
        self.assertEqual(({'errors': 1}, 'B'), (self.hits(result), result['phase']))
        shutil.rmtree(self.root / 'works')
        for receipt in ({'path': 7}, {'path': []}, {'path': ''}, []):
            with self.subTest(receipt=receipt):
                self.variant(state={'design_files': receipt})
                result = self.scan()
                self.assertEqual(({'errors': 1}, 'B'), (self.hits(result), result['phase']))
                shutil.rmtree(self.root / 'works')
        frozen = self.variant(state={'design_files': {'path': 'vendor/designs/abc'}}) / 'vendor/designs/abc/card'
        frozen.mkdir(parents=True)
        (frozen / 'design.json').write_text('null')
        result = self.scan()
        self.assertEqual(({'errors': 1}, 'B'), (self.hits(result), result['phase']))
        shutil.rmtree(self.root / 'works')
        cards = self.temp / 'null-cards'
        (cards / 'nothing').mkdir(parents=True)
        (cards / 'nothing' / 'design.json').write_text('null')
        result = self.scan({'design_root': str(cards)})
        self.assertEqual(({'errors': 1}, 'B'), (self.hits(result), result['phase']))

    def test_user_card_root_is_scanned_without_any_variant(self):
        cards = self.temp / 'cards'
        self.card(cards / 'unused', {'storyboard': {'enabled': True}, 'checks': ['director']})
        result = self.scan({'design_root': str(cards)})
        self.assertEqual(({'new_card_fields': 1}, 'B'), (self.hits(result), result['phase']))
        self.card(cards / 'dense', thresholds={'max_screen_texts': 3})
        self.assertEqual({'new_card_fields': 2}, self.hits(self.scan({'design_root': str(cards)})))
        shutil.rmtree(cards)
        (cards / 'broken').mkdir(parents=True)
        (cards / 'broken/design.json').write_text('{not json')
        result = self.scan({'design_root': str(cards)})
        self.assertEqual(({'errors': 1}, 'B'), (self.hits(result), result['phase']))

    def test_links_are_errors_and_are_never_opened(self):
        targets = self.temp / 'targets'
        real = self.card(targets / 'real', {'storyboard': {'enabled': True}, 'checks': ['director']}).parent
        dangling = self.temp / 'configured-designs'
        dangling.symlink_to(self.temp / 'missing-designs')
        result = self.scan({'design_root': str(dangling)})
        self.assertEqual(({'errors': 1}, 'B'), (self.hits(result), result['phase']))
        self.assertEqual(str(dangling), result['errors'][0]['path'])
        linked_root = self.temp / 'linked-root'
        linked_root.symlink_to(targets)
        cards = self.temp / 'cards'
        cards.mkdir()
        (cards / 'linkdir').symlink_to(real)
        (cards / 'linkfile').mkdir()
        (cards / 'linkfile/design.json').symlink_to(real / 'design.json')
        (cards / 'hard').mkdir()
        hard = targets / 'hard.json'
        hard.write_text(real.joinpath('design.json').read_text())
        os.link(hard, cards / 'hard/design.json')
        forbidden = [linked_root, targets, real, real / 'design.json', cards / 'linkdir', cards / 'linkfile/design.json']
        identity = (os.stat(hard).st_dev, os.stat(hard).st_ino)
        opened = []
        real_open, path_open, read_text = open, Path.open, Path.read_text

        def track(path):
            opened.append(Path(path))
            return path

        with mock.patch('builtins.open', side_effect=lambda file, *a, **k: real_open(track(file), *a, **k)), \
                mock.patch.object(Path, 'open', lambda self, *a, **k: path_open(track(self), *a, **k)), \
                mock.patch.object(Path, 'read_text', lambda self, *a, **k: read_text(track(self), *a, **k)):
            for root in (linked_root, cards):
                with self.subTest(root=root.name):
                    result = self.scan({'design_root': str(root)})
                    self.assertEqual('B', result['phase'])
                    self.assertTrue(result['errors'])
                    self.assertEqual([], result['new_card_fields'])
        reported = {item['path'] for item in result['errors']}
        self.assertTrue({str(cards / 'linkdir'), str(cards / 'linkfile/design.json'), str(cards / 'hard/design.json')} <= reported)
        for path in opened:
            self.assertNotIn(path, forbidden)
            self.assertFalse(any(path == item or item in path.parents for item in (targets, linked_root)), path)
            if path.exists():
                self.assertNotEqual(identity, (os.stat(path).st_dev, os.stat(path).st_ino))

    def test_workstore_comes_from_the_tool_configuration(self):
        external = self.temp / 'external-store'
        variant = self.variant(store=external)
        self.draft(variant, metadata={'module_texts_version': 1}, files={'index.html': CANVAS})
        (self.root / '.studio/.runtime').mkdir(parents=True)
        (self.root / '.studio/.runtime/work-root').write_text(str(external))
        result = self.scan()
        self.assertEqual(({'legacy_canvas_drafts': 1}, 'B'), (self.hits(result), result['phase']))
        (self.root / '.studio/.runtime/work-root').write_text(str(self.temp / 'missing-store'))
        result = self.scan()
        self.assertEqual(({'errors': 1}, 'B'), (self.hits(result), result['phase']))
        (self.root / '.studio/.runtime/work-root').unlink()
        self.draft(self.variant(), metadata={'module_texts_version': 2, 'module_texts_rules': 2})
        self.assertEqual({'module_texts_v2': 1}, self.hits(self.scan()), 'unconfigured scans <root>/works')

    def test_clean_store_with_the_shipped_cards_is_phase_a(self):
        store = self.temp / 'clean-store'
        variant = self.variant(store=store)
        self.draft(variant, plan='---\n{"plan_format":"3.7.0"}\n---\n## S01\n| 普通 | 2 | #a | b |\n')
        self.draft(variant, 'draft-v002', metadata={'module_texts_version': 1}, files={'index.html': '<p>plain</p>'})
        with mock.patch.dict(os.environ, {'HYPERFRAMES_AI_WORK_ROOT': str(store)}):
            result = visual_plan.rollback_scan(REPO, {})
        self.assertEqual('A', result['phase'], result)


@unittest.skipUnless(shutil.which('git'), 'git is required to assemble the rollback build')
class RollbackBuildTest(DraftFixture):
    """The assembled rollback build refuses what the guard refuses, through its real accept entry."""

    def rollback_build(self):
        known = subprocess.run(['git', '-C', str(REPO), 'cat-file', '-e', ROLLBACK_BASE + '^{commit}'], capture_output=True)
        if known.returncode:
            self.skipTest(f'rollback base {ROLLBACK_BASE[:12]} is not in this history (shallow clone)')
        build = self.root.parent / (self.root.name + '-rollback')
        if build.exists():
            shutil.rmtree(build)
        shutil.copytree(self.root, build, symlinks=True)
        archive = subprocess.run(['git', '-C', str(REPO), 'archive', ROLLBACK_BASE, '.studio'], capture_output=True, check=True)
        subprocess.run(['tar', '-x', '-C', str(build)], input=archive.stdout, check=True)
        # Step 2: append the self-contained guard block.
        source = (REPO / '.studio/module_texts.py').read_text()
        begin, end = '# --- rollback guard: begin ---', '# --- rollback guard: end ---'
        block = source[source.index(begin):source.index(end) + len(end)]
        target = build / '.studio/module_texts.py'
        target.write_text(target.read_text() + '\n\n' + block + '\n')
        # Step 3: insert four lines before the only version-1 gate.
        work = build / '.studio/work.py'
        lines_ = work.read_text().splitlines(keepends=True)
        anchor = "    if metadata.get('module_texts_version') == 1:\n"
        self.assertEqual(1, lines_.count(anchor), 'rollback anchor must be unique')
        at = lines_.index(anchor)
        lines_[at:at] = ['    import module_texts as _rollback_texts\n',
                         "    _reason = _rollback_texts.rollback_accept_guard(metadata, preview / 'source-snapshot')\n",
                         '    if _reason:\n', '        raise HarnessError(_reason)\n']
        work.write_text(''.join(lines_))
        self.addCleanup(shutil.rmtree, build, True)
        return build

    def old_accept(self, build, draft, *extra):
        env = {key: value for key, value in os.environ.items() if not key.startswith('HYPERFRAMES_AI_')}
        return subprocess.run([sys.executable, '-I', '-B', str(build / '.studio/work.py'), *self.scope,
                               'preview', 'accept', draft, *extra], capture_output=True, text=True, env=env, timeout=120)

    def tree(self, variant):
        return {path.relative_to(variant).as_posix(): path.read_bytes() for path in sorted(variant.rglob('*')) if path.is_file()}

    def register_movie(self):
        """Imported Drafts carry their own media, so a copied WorkStore needs no live Studio record."""
        self.movies = getattr(self, 'movies', 0) + 1
        movie = self.root / f'imported-{self.movies}.mp4'
        movie.write_bytes(b'synthetic import fixture %d, not a rendered video' % self.movies)
        return self.call('preview', 'register', str(movie))

    def test_pre_upgrade_canvas_draft_through_scan_guard_and_rollback_build(self):
        self.canvas()
        old = self.register_movie()
        self.legacy(old, inventory=False)
        self.locks()
        result = visual_plan.rollback_scan(self.root, {})
        self.assertEqual([(self.variant.parent.parent.name, 'main', old)],
                         [(item['work'], item['variant'], item['draft']) for item in result['legacy_canvas_drafts']])
        self.assertEqual('B', result['phase'])
        snapshot = lambda draft: self.variant / 'previews' / draft / 'source-snapshot'
        self.assertIn('canvas', module_texts.rollback_accept_guard(self.metadata(old), snapshot(old)))
        build = self.rollback_build()
        old_variant = build / self.variant.relative_to(self.root)
        before = self.tree(old_variant)
        for extra in ((), ('--confirm-embedded', 'S01')):
            with self.subTest(extra=extra):
                done = self.old_accept(build, old, *extra)
                self.assertEqual(2, done.returncode, done.stderr)
                self.assertIn('undeclared canvas', done.stderr)
                self.assertEqual(before, self.tree(old_variant))
        new = self.register_movie()
        result = visual_plan.rollback_scan(self.root, {})
        self.assertEqual([old], [item['draft'] for item in result['legacy_canvas_drafts']])
        self.assertEqual([new], [item['draft'] for item in result['module_texts_v2']])
        self.assertIn('version 2', module_texts.rollback_accept_guard(self.metadata(new), snapshot(new)))
        self.locks()
        build = self.rollback_build()
        old_variant = build / self.variant.relative_to(self.root)
        before = self.tree(old_variant)
        done = self.old_accept(build, new, '--confirm-embedded', 'S01')
        self.assertEqual(2, done.returncode, done.stderr)
        self.assertIn('module_texts_version 2', done.stderr)
        self.assertEqual(before, self.tree(old_variant))

    def test_guard_lets_plain_and_font_lock_drafts_reach_the_old_gate(self):
        plain = self.register_movie()
        self.legacy(plain, inventory=False)
        self.assertIsNone(module_texts.rollback_accept_guard(self.metadata(plain), self.variant / 'previews' / plain / 'source-snapshot'))
        self.locks()
        done = self.old_accept(self.rollback_build(), plain)
        self.assertEqual(0, done.returncode, done.stderr)
        self.font_lock()
        self.canvas()
        locked = self.register_movie()
        self.legacy(locked, inventory=True)
        self.locks()
        build = self.rollback_build()
        done = self.old_accept(build, locked)
        self.assertEqual(2, done.returncode)
        self.assertIn('per Scene', done.stderr)
        done = self.old_accept(build, locked, '--confirm-embedded', 'S01')
        self.assertEqual(0, done.returncode, done.stderr)

    def test_accepted_canvas_draft_is_not_listed(self):
        self.canvas()
        draft = self.register()
        self.open(draft)
        self.call('preview', 'accept', draft, '--confirm-embedded', 'S01')
        self.legacy(draft, inventory=True)
        self.assertEqual([], visual_plan.rollback_scan(self.root, {})['legacy_canvas_drafts'])


if __name__ == '__main__':
    unittest.main()
