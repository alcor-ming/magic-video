"""Real lifecycle functions with isolated files; mock only Studio transport/sampling."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil
import unittest
from unittest import mock

from PIL import Image
import test_visual_plan as legacy_fixture
import test_work_cli as work_fixture
from test_work_cli import WORK_CLI as cli
from test_v370 import plan
import asset_contract
import component_harness
import critic
import design_snapshot
import lines
import visual_memory


class V370CliTest(unittest.TestCase):
    run_cli = legacy_fixture.VisualPlanTest.run_cli
    update = legacy_fixture.VisualPlanTest.update

    def setUp(self):
        legacy_fixture.VisualPlanTest.setUp(self)
        state = cli.read_json(self.variant / 'variant.yaml')
        # This suite deliberately constructs the legacy line-only state.
        for key in ('design_live', 'design', 'design_snapshot', 'design_sha256', 'design_values', 'design_sources'):
            state.pop(key, None)
        state['line'] = lines.bind({'mode': 'explainer'})
        state['settings'] = {'direction_approval': False, 'critic.provider': 'off'}
        cli.write_variant(self.variant, state)
        metadata = {**cli.plan_metadata(self.variant, state), 'status': 'draft'}
        self.plan_path = self.variant / 'ANIMATION_PLAN.md'
        self.plan_path.write_text('---\n' + json.dumps(metadata) + '\n---\n' + plan().split('---\n', 2)[2])
        self.cli_path = self.root / 'cli.js'
        self.cli_path.write_text('// isolated transport identity')
        self.scope = ('--work', self.variant.parent.parent.name, '--variant', 'main')
        def start(executable, project, port, **kwargs):
            return {'port': 3101, 'studioUrl': f'http://127.0.0.1:3101/#project/{project.name}', 'pid': 123}
        self.addCleanup(mock.patch.stopall)
        mock.patch.object(cli.studio_preview, 'start', side_effect=start).start()
        mock.patch.object(cli.studio_preview, 'context', return_value={}).start()

    def call(self, *args):
        return self.run_cli(*self.scope, *args, '--json').strip()

    def test_creator_recovers_same_object_from_cli_evidence(self):
        import os
        before_cwd = Path.cwd()
        self.addCleanup(os.chdir, before_cwd)
        os.chdir(self.root)
        located = json.loads(self.run_cli('current'))
        self.assertEqual(self.scope[1], located['work'])
        before = json.loads(self.call('status'))
        self.call('settings', 'set', 'critic.model', 'text-only')
        opened = json.loads(self.call('preview', 'open', 'current', '--hyperframes-cli', str(self.cli_path), '--no-open'))
        self.assertEqual('current', opened['target'])
        with mock.patch.object(cli.visual_diagnostics, 'probe', side_effect=self.sampled):
            evidence = json.loads(self.call('critic', 'round', '--hyperframes-cli', str(self.cli_path), '--browser', '/usr/bin/google-chrome'))
        self.assertEqual('unverified', evidence['visual_review'])
        self.assertTrue((Path(evidence['package']) / 'contact-sheet.png').is_file())
        # A fresh invocation recovers from disk; a lost reply is not a reason to replay new.
        self.scope = ('--work', located['work'], '--variant', located['variant'])
        recovered = json.loads(self.call('status'))
        self.assertEqual(before['path'], recovered['path'])
        self.assertEqual('text-only', recovered['variant']['settings']['critic.model'])
        self.assertEqual(1, len(json.loads(self.run_cli('list', '--json'))))
        self.assertIsNone(recovered['variant']['accepted_preview'])

    def test_settings_cli_precedence_and_creation_binding(self):
        self.assertEqual({'id': 'explainer', 'version': 1}, cli.read_json(self.variant / 'variant.yaml')['line'])
        self.call('settings', 'set', '--layer', 'user', 'direction_approval', 'true')
        self.call('settings', 'set', 'direction_approval', 'false')
        values = json.loads(self.call('settings', 'show'))['values']
        self.assertEqual({'value':False, 'source':'variant'}, values['direction_approval'])
        self.call('settings', 'unset', 'direction_approval')
        self.assertEqual('user', json.loads(self.call('settings', 'show'))['values']['direction_approval']['source'])
        for key, value in [('direction_approval', '1'), ('unknown','true'), ('critic.model','   ')]:
            with self.assertRaises(cli.HarnessError):
                self.call('settings', 'set', key, value)

    def test_old_provider_does_not_block_unrelated_settings_edit(self):
        state = cli.read_json(self.variant / 'variant.yaml')
        state['settings']['critic.provider'] = 'codex-subagent'
        cli.write_variant(self.variant, state)
        self.call('settings', 'set', 'critic.max_rounds', '2')
        self.assertEqual('codex-subagent', cli.read_json(self.variant / 'variant.yaml')['settings']['critic.provider'])
        with self.assertRaises(cli.HarnessError):
            self.call('settings', 'set', 'critic.provider', 'codex-subagent')
        self.call('settings', 'set', 'critic.provider', 'external')

    def test_direction_toggle_accepts_only_exact_draft_and_plan(self):
        draft = self.call('preview', 'register')
        preview = self.variant / 'previews' / draft
        frozen = (preview / 'ANIMATION_PLAN.md').read_bytes()
        self.call('preview', 'open', draft, '--hyperframes-cli', str(self.cli_path), '--no-open')
        self.call('settings', 'set', 'direction_approval', 'true')
        with self.assertRaisesRegex(cli.HarnessError, 'not approved'):
            self.call('preview', 'accept', draft)
        self.call('settings', 'set', 'direction_approval', 'false')
        content = self.plan_path.read_bytes()
        self.plan_path.write_bytes(content + b'changed direction')
        with self.assertRaisesRegex(cli.HarnessError, 'inputs changed'):
            self.call('preview', 'accept', draft)
        self.plan_path.write_bytes(content)
        self.call('preview', 'accept', draft)
        state = cli.read_json(self.variant / 'variant.yaml')
        self.assertFalse(state['draft_acceptance']['direction_approval'])
        self.assertEqual('approved', cli.read_frontmatter(self.plan_path)['status'])
        self.assertEqual(frozen, (preview / 'ANIMATION_PLAN.md').read_bytes())
        cli.assert_preview_ready(self.variant, state)
        self.assertFalse(list(self.variant.rglob('*.mp4')))
        self.assertFalse(list(self.variant.rglob('*.webm')))

    def test_embedded_text_confirmation_is_frozen_per_scene(self):
        import module_texts
        import test_module_texts
        with mock.patch.object(module_texts, 'needs_inventory', return_value=True), \
                mock.patch.object(module_texts, 'collect', return_value=test_module_texts.inventory()):
            draft = self.call('preview', 'register')
            preview = self.variant / 'previews' / draft
            self.call('preview', 'open', draft, '--hyperframes-cli', str(self.cli_path), '--no-open')
            with self.assertRaisesRegex(cli.HarnessError, 'per Scene'):
                self.call('preview', 'accept', draft)
            self.assertIsNone(cli.read_json(self.variant / 'variant.yaml')['accepted_preview'])
            frozen = (preview / 'module-texts.json').read_bytes()
            (preview / 'module-texts.json').write_bytes(frozen + b' ')
            with self.assertRaisesRegex(cli.HarnessError, 'inventory changed'):
                self.call('preview', 'accept', draft, '--confirm-embedded', 'S01')
            (preview / 'module-texts.json').write_bytes(frozen)
            self.call('preview', 'accept', draft, '--confirm-embedded', 'S01')
            receipt = cli.read_json(preview / 'embedded-text-acceptance.json')
            self.assertEqual([{'scene':'S01','confirmed':True}], receipt['scenes'])
            self.assertEqual(cli.preview_metadata(preview)['module_texts_sha256'], receipt['module_texts_sha256'])

    def sampled(self, request, *args):
        destination = Path(request['evidence_dir'])
        destination.mkdir(parents=True)
        samples = []
        for time in (0, .5, 1, 1.5, 1.8, 1.9, 2 - 1/request['fps'], 2, 2.1, 2.2, 2.4, 3, 3.5):
            name = f'{time:.6f}.png'
            Image.new('RGB', (32, 18), 'white').save(destination / name)
            samples.append({'time':round(time,6), 'ready':True, 'texts':[], 'rhythm_candidates':[], 'carry':[], 'screenshot':name})
        return {'samples':samples, 'timeline':[], 'unverified':[], 'boundaries':[0,2]}

    def test_imported_draft_rechecks_reenabled_direction_approval(self):
        movie = self.root / 'imported.mp4'
        movie.write_bytes(b'synthetic import fixture, not a rendered video')
        draft = self.call('preview', 'register', str(movie))
        self.call('settings', 'set', 'direction_approval', 'true')
        with self.assertRaisesRegex(cli.HarnessError, 'not approved'):
            self.call('preview', 'accept', draft)
        self.assertIsNone(cli.read_json(self.variant / 'variant.yaml')['accepted_preview'])

    def test_critic_feed_sheet_keeps_every_frame_at_phone_width_in_time_order(self):
        package = self.root / 'feed-evidence'
        images = package / 'images'
        images.mkdir(parents=True)
        samples = []
        for time in reversed(range(81)):
            name = f'{time}.png'
            Image.new('RGB', (640, 360), (time + 1, 50, 100)).save(images / name)
            samples.append({'time': time, 'ready': True, 'screenshot': name})
        report = {'status': 'diagnostic_only', 'samples': samples}
        entry = {'settings': {'critic.provider': {'value': 'off'}}}
        files = critic.package(package, report, {}, [], entry)
        self.assertTrue((package / 'feed-sheet.png').is_file())
        self.assertEqual(critic.hashes(package)['feed-sheet.png'], files['feed-sheet.png'])
        with Image.open(package / 'feed-sheet.png') as sheet:
            self.assertEqual((4 * 480, 21 * (270 + 23)), sheet.size)
            for time in range(81):
                x, y = (time % 4) * 480, (time // 4) * 293
                with self.subTest(time=time):
                    self.assertEqual((time + 1, 50, 100), sheet.getpixel((x, y)))
                    self.assertEqual((time + 1, 50, 100), sheet.getpixel((x + 479, y + 269)))
                    self.assertEqual((255, 255, 255), sheet.getpixel((x + 479, y + 270)))
                    self.assertLess(sheet.crop((x, y + 270, x + 480, y + 293)).convert('L').getextrema()[0], 255)
        viewer = (package / 'index.html').read_text()
        self.assertIn('<a href="contact-sheet.png">Contact sheet</a> <a href="feed-sheet.png">feed-sheet.png</a>', viewer)
        self.assertIn('480 px 宽约等于手机信息流里的实际大小；在这张图上读不出的字和脸，手机上也读不出', viewer)

    def test_two_rounds_off_mode_and_previous_issue_coverage(self):
        mock.patch.object(cli.visual_diagnostics, 'probe', side_effect=self.sampled).start()
        self.call('settings', 'set', 'critic.provider', 'external')
        one = json.loads(self.call('critic','round','--hyperframes-cli',str(self.cli_path),'--browser','/usr/bin/google-chrome'))
        self.assertEqual('unverified', one['visual_review'])
        self.assertTrue(one['human_checks'])
        package = Path(one['package'])
        self.assertTrue((package/'PROMPT.md').is_file())
        self.assertTrue((package/'contact-sheet.png').is_file())
        pairs = json.loads((package/'boundary-pairs.json').read_text())
        self.assertEqual('sampled', pairs[0]['status'])
        self.assertEqual(6, len(json.loads((package/'strips.json').read_text())[1]['frames']))
        ledger_path = self.variant/'critic/ledger.json'
        ledger = cli.read_json(ledger_path)
        entry = ledger['rounds'][0]
        verdict = {key:entry[key] for key in ('round','draft_id','snapshot_sha256')}
        verdict.update(new_issues=[{'id':'Q1','description':'sample visual issue'}], previous=[])
        file = self.root/'verdict.json'; cli.write_json(file,verdict)
        self.call('critic','record','--file',str(file))
        limited = json.loads(self.call('critic','round','--automatic','--hyperframes-cli',str(self.cli_path),'--browser','/usr/bin/google-chrome'))
        self.assertEqual('round_limit',limited['status'])
        self.call('settings','set','critic.provider','off')
        two = json.loads(self.call('critic','round','--hyperframes-cli',str(self.cli_path),'--browser','/usr/bin/google-chrome'))
        self.assertFalse((Path(two['package'])/'PROMPT.md').exists())
        entry = cli.read_json(ledger_path)['rounds'][1]
        verdict = {key:entry[key] for key in ('round','draft_id','snapshot_sha256')}
        verdict.update(new_issues=[],previous=[]);cli.write_json(file,verdict)
        with self.assertRaisesRegex(cli.HarnessError,'every previous'):
            self.call('critic','record','--file',str(file))
        verdict['previous']=[{'id':'Q1','status':'FIXED','detail':'frame evidence'}];cli.write_json(file,verdict)
        self.call('critic','record','--file',str(file))
        ledger=cli.read_json(ledger_path)
        self.assertEqual(2,len(ledger['rounds']))
        self.assertEqual([],critic.pending_issues(ledger['rounds']))
        self.assertIsNone(cli.read_json(self.variant/'variant.yaml')['accepted_preview'])
        self.assertEqual('draft',cli.read_frontmatter(self.plan_path)['status'])
        self.assertFalse(list(self.variant.rglob('*.mp4')))


class PlanCardFreezeTest(unittest.TestCase):
    run_cli = legacy_fixture.VisualPlanTest.run_cli
    update = legacy_fixture.VisualPlanTest.update
    invoke = work_fixture.WorkCliTest.invoke
    card_id = 'fixture-card'
    target = 'plan-v001'

    def setUp(self):
        legacy_fixture.VisualPlanTest.setUp(self)
        self.cards = self.root / 'external-cards'
        card_dir = self.cards / self.card_id
        self.asset = card_dir / 'assets/marker'
        self.asset.mkdir(parents=True)
        self.card_file = card_dir / 'design.json'
        self.guide = card_dir / 'GUIDE.md'
        self.guide.write_text('reviewed guide')
        self.card = cli.designs.get('stage-full')
        self.card.update(id=self.card_id, version=1)
        self.card['defaults']['cover']['enabled'] = False
        cli.write_json(self.card_file, self.card)
        cli.write_json(self.asset / 'asset.json', {'schema_version': 1, 'id': 'marker', 'version': 1,
                                                 'kind': 'media', 'entry': 'marker.svg'})
        (self.asset / 'marker.svg').write_bytes(b'<svg viewBox="0 0 1 1"><path d="M0 0h1v1z"/></svg>')
        self.enterContext(mock.patch.object(cli.designs, 'user_root', return_value=self.cards))
        self.state_path = self.variant / 'variant.yaml'
        self.plan_path = self.variant / 'ANIMATION_PLAN.md'
        state = cli.read_json(self.state_path)
        state.update(design=self.card_id, design_live=True, design_version=1, line={'id': self.card_id, 'version': 1})
        cli.refresh_card_values(state, self.card)
        cli.write_variant(self.variant, state)
        self.plan_body = plan(card=self.card).split('---\n', 2)[2]
        self.plan_body += f'\nApproved component: {self.card_id}/marker\n'
        self.write_plan(state)
        self.scope = ('--work', self.variant.parent.parent.name, '--variant', self.variant.name)
        transport = self.root / 'cli.js'
        transport.write_text('// Studio transport fixture')
        self.enterContext(mock.patch.dict(os.environ, {'HYPERFRAMES_CLI': str(transport)}))
        self.enterContext(mock.patch.object(cli.studio_preview, 'start', side_effect=lambda _, project, *args, **kwargs: {
            'port': 3101, 'studioUrl': f'http://127.0.0.1:3101/#project/{project.name}', 'pid': 123}))
        self.enterContext(mock.patch.object(cli.studio_preview, 'context', return_value={}))
        self.binding = self.root / 'binding.json'
        cli.write_json(self.binding, {'schema_version': 3, 'component_ref': self.card_id + '/marker', 'scene': 'S01',
                                      'usage': {'role': 'auxiliary', 'required': True}})
        self.call('plan', 'refresh')

    def write_plan(self, state):
        metadata = {**cli.plan_metadata(self.variant, state), 'status': 'draft'}
        self.plan_path.write_text('---\n' + json.dumps(metadata) + '\n---\n' + self.plan_body)

    def call(self, *args, expected=0):
        return self.invoke(*self.scope, *args, expected=expected)

    def advance(self, *, expected=0):
        return self.call('workflow', 'advance', 'plan', '--sha256', cli.file_sha256(self.plan_path), expected=expected)

    def register_plan(self):
        self.assertEqual(self.target, self.call('preview', 'register', '--purpose', 'plan'))
        return self.variant / 'previews' / self.target / 'preview.md'

    def install(self, *args, expected=0):
        return self.call('component', 'install', self.card_id + '/marker', '--binding-file', str(self.binding),
                         *args, expected=expected)

    def mount_marker(self):
        scene = self.project / 'compositions/S01.html'
        scene.write_text(scene.read_text() + f'<img src="../vendor/components/{self.card_id}/marker/v1/marker.svg">')

    @contextmanager
    def card_reads(self, expected):
        with mock.patch.object(design_snapshot, 'stage', wraps=design_snapshot.stage) as stage, \
                mock.patch.object(cli.designs, 'catalog', side_effect=AssertionError('unexpected catalog read')) as catalog, \
                mock.patch.object(cli.designs, 'require', side_effect=AssertionError('unexpected card read')) as require:
            yield
            self.assertEqual(expected, stage.call_count)
            catalog.assert_not_called()
            require.assert_not_called()

    def assert_refresh_is_unchanged(self):
        before = self.plan_path.read_bytes()
        digest = cli.file_sha256(self.plan_path)
        with self.card_reads(0):
            refreshed = json.loads(self.call('plan', 'refresh'))
            self.assertFalse(refreshed['changed'])
            self.assertEqual(before, self.plan_path.read_bytes())
            self.assertEqual(digest, cli.file_sha256(self.plan_path))
            self.assertEqual('draft-v001', self.call('preview', 'register'))

    def test_workflow_advance_stages_once_and_refresh_preserves_confirmed_sha(self):
        self.assertFalse((self.project / 'COMPONENT_LOCK.json').exists())
        with self.card_reads(1):
            self.assertFalse(json.loads(self.call('plan', 'refresh'))['changed'])
        self.assertIs(cli.read_frontmatter(self.plan_path)['design_live'], True)
        before = self.plan_path.read_bytes()
        with self.card_reads(1):
            confirmation = json.loads(self.advance())
        state = cli.read_json(self.state_path)
        self.assertEqual(design_snapshot.receipt_digest(state['design_files']), confirmation['design_files_sha256'])
        self.assertTrue(cli.confirmed_input(self.variant, state, 'plan'))
        state['design_files']['files']['card/GUIDE.md'] = '0' * 64
        self.assertFalse(cli.confirmed_input(self.variant, state, 'plan'))
        self.assertEqual(before, self.plan_path.read_bytes())
        self.assert_refresh_is_unchanged()

    def test_live_plan_refresh_persists_new_card_version_before_registration_and_advance(self):
        original = cli.read_frontmatter(self.plan_path)
        self.assertEqual(1, original['line']['version'])
        cli.write_json(self.card_file, {**self.card, 'version': 2})

        with self.card_reads(1):
            refreshed = json.loads(self.call('plan', 'refresh'))
        self.assertTrue(refreshed['changed'])
        self.assertEqual(original['revision'] + 1, refreshed['revision'])
        state = cli.read_json(self.state_path)
        metadata = cli.read_frontmatter(self.plan_path)
        self.assertEqual({'id': self.card_id, 'version': 2}, state['line'])
        self.assertEqual(state['line'], metadata['line'])
        self.assertEqual(2, state['design_version'])
        self.assertEqual(refreshed['revision'], state['plan_revision'])
        self.assertEqual(refreshed['revision'], metadata['revision'])
        self.assertTrue(state['design_live'])

        with self.card_reads(1):
            self.assertFalse(json.loads(self.call('plan', 'refresh'))['changed'])
        with self.card_reads(1):
            reviewed = cli.read_frontmatter(self.register_plan())['reviewed_design_files_sha256']
        with self.card_reads(1):
            confirmation = json.loads(self.advance())
        state = cli.read_json(self.state_path)
        self.assertTrue(confirmation['confirmed'])
        self.assertFalse(state['design_live'])
        self.assertEqual(2, state['design_files']['design']['version'])
        self.assertEqual(reviewed, confirmation['design_files_sha256'])

    def test_visual_plan_accept_stages_once_and_refresh_preserves_approved_bytes(self):
        self.assertFalse((self.project / 'COMPONENT_LOCK.json').exists())
        with self.card_reads(1):
            path = self.register_plan()
        reviewed = cli.read_frontmatter(path)['reviewed_design_files_sha256']
        with self.card_reads(1):
            opened = json.loads(self.call('preview', 'open', self.target, '--no-open'))
        self.assertEqual(self.target, opened['target'])
        with self.card_reads(1):
            self.assertTrue(json.loads(self.call('text', 'check', '--target', self.target))['ok'])
        with self.card_reads(1), mock.patch.object(cli.visual_diagnostics, 'probe', side_effect=self.sampled):
            diagnostic = json.loads(self.call('preview', 'diagnose', self.target, '--browser', 'fixture-browser'))
            self.assertEqual([], diagnostic['cross_version_differences'])
        with self.card_reads(1):
            self.assertEqual([], json.loads(self.call('preview', 'diff', self.target))['changed_files'])
        with self.card_reads(1):
            self.assertEqual(self.target, self.call('preview', 'accept', self.target))
        state = cli.read_json(self.state_path)
        self.assertEqual(reviewed, state['accepted_visual_plan_design_files_sha256'])
        self.assertEqual(reviewed, design_snapshot.receipt_digest(state['design_files']))
        self.assert_refresh_is_unchanged()

    def test_both_confirmations_and_live_review_reject_a_changed_guide(self):
        self.register_plan()
        before = self.state_path.read_bytes(), self.plan_path.read_bytes()
        self.guide.write_text('same version, different guide')
        with self.card_reads(1):
            self.assertIn('re-register', self.call('preview', 'open', self.target, '--no-open', expected=2))
        with self.card_reads(1):
            self.assertIn('re-register', self.call('preview', 'accept', self.target, expected=2))
        with self.card_reads(1):
            self.assertIn('re-register', self.advance(expected=2))
        self.assertEqual(before, (self.state_path.read_bytes(), self.plan_path.read_bytes()))
        self.assertFalse((self.variant / 'vendor/designs').exists())
        self.assertFalse((self.variant / 'cover').exists())
        self.assertEqual('plan-v002', self.call('preview', 'register', '--purpose', 'plan'))

    def test_direct_confirmation_compares_persisted_defaults_and_capabilities(self):
        before = self.state_path.read_bytes(), self.plan_path.read_bytes()
        for key in ('defaults', 'capabilities'):
            with self.subTest(key=key):
                card = cli.read_json(self.card_file)
                if key == 'defaults':
                    card[key]['sfx']['enabled'] = not card[key]['sfx']['enabled']
                else:
                    card[key]['rolls'] = not card[key]['rolls']
                cli.write_json(self.card_file, card)
                with self.card_reads(1):
                    self.assertIn(key, self.advance(expected=2))
                self.assertEqual(before, (self.state_path.read_bytes(), self.plan_path.read_bytes()))
                self.assertFalse((self.variant / 'vendor/designs').exists())
                self.assertFalse((self.variant / 'cover').exists())
                cli.write_json(self.card_file, self.card)
        self.advance()
        self.assertFalse(cli.read_json(self.state_path)['design_live'])

    def test_pre_upgrade_plan_requires_reregistration_even_after_another_freeze(self):
        path = self.register_plan()
        data = cli.read_frontmatter(path)
        data.pop('reviewed_design_files_sha256')
        cli.atomic_write(path, '---\n' + json.dumps(data) + '\n---\n' + cli.document_body(path))
        before = self.state_path.read_bytes()
        with self.card_reads(0):
            self.assertIn('re-register', self.call('preview', 'accept', self.target, expected=2))
            self.assertIn('re-register', self.advance(expected=2))
        self.assertEqual(before, self.state_path.read_bytes())
        self.assertFalse((self.variant / 'vendor/designs').exists())
        state = cli.read_json(self.state_path)
        cli.adopt_card_files(state, design_snapshot.freeze(self.variant, self.card_id))
        cli.write_variant(self.variant, state)
        with self.card_reads(0):
            self.assertIn('re-register', self.call('preview', 'accept', self.target, expected=2))
        state['accepted_visual_plan'] = self.target
        cli.write_variant(self.variant, state)
        self.update('ANIMATION_PLAN.md', status='approved', visual_plan=self.target)
        with self.card_reads(0):
            self.assertEqual(self.target, self.call('preview', 'accept', self.target))
        self.assertEqual(design_snapshot.receipt_digest(state['design_files']),
                         cli.read_json(self.state_path)['accepted_visual_plan_design_files_sha256'])

    def test_json_only_and_no_card_plans_preserve_legacy_receipts(self):
        state = cli.read_json(self.state_path)
        state.pop('design_live')
        state.update(cli.card_view(self.card))
        cli.write_variant(self.variant, state)
        self.write_plan(state)
        with self.card_reads(0):
            path = self.register_plan()
            self.assertNotIn('reviewed_design_files_sha256', cli.read_frontmatter(path))
            self.assertEqual(self.target, self.call('preview', 'accept', self.target))
            self.assertNotIn('design_files_sha256', json.loads(self.advance()))
        for key in ('design', 'design_snapshot', 'design_sha256', 'line', 'capabilities'):
            state.pop(key)
        cli.write_variant(self.variant, state)
        self.write_plan(state)
        with self.card_reads(0):
            self.assertEqual('plan-v002', self.call('preview', 'register', '--purpose', 'plan'))
            self.assertEqual('plan-v002', self.call('preview', 'accept', 'plan-v002'))
            self.assertNotIn('design_files_sha256', json.loads(self.advance()))

    def test_visual_plan_accept_restores_document_on_variant_write_failure(self):
        self.register_plan()
        before = self.state_path.read_bytes(), self.plan_path.read_bytes()
        with mock.patch.object(cli, 'write_variant', side_effect=cli.HarnessError('injected write failure')):
            self.assertIn('injected write failure', self.call('preview', 'accept', self.target, expected=2))
        self.assertEqual(before, (self.state_path.read_bytes(), self.plan_path.read_bytes()))
        self.assertEqual(self.target, self.call('preview', 'accept', self.target))

    def test_component_install_uses_frozen_source_and_draft_rejects_drift_before_cover(self):
        self.advance()
        original = (self.asset / 'marker.svg').read_bytes()
        (self.asset / 'marker.svg').write_bytes(b'<svg viewBox="0 0 2 2"><path d="M0 0h2v2z"/></svg>')
        error = self.install('--source', str(self.asset), expected=2)
        self.assertIn('variant design-update', error)
        self.assertFalse((self.project / 'COMPONENT_LOCK.json').exists())
        with self.card_reads(0):
            self.install()
        self.mount_marker()
        installed = self.project / f'vendor/components/{self.card_id}/marker/v1/marker.svg'
        self.assertEqual(original, installed.read_bytes())
        component_harness.verify_installation(self.project)

        # Install a valid different package at the same version, bypassing the Work CLI gate.
        shutil.rmtree(installed.parent)
        (self.project / 'COMPONENT_LOCK.json').unlink()
        binding = cli.read_json(self.binding)
        package = self.root / 'changed-package'
        release = asset_contract.freeze_source(self.asset, package, card_ref=binding['component_ref'])
        binding['component_ref'] = release['component_ref']
        component_harness.install_component(package, self.project, binding)
        component_harness.verify_installation(self.project)
        before = self.state_path.read_bytes(), self.plan_path.read_bytes()
        with self.card_reads(0), mock.patch.object(cli, 'prepare_draft_cover') as cover:
            self.assertIn('same_version_hash_mismatch', self.call('preview', 'register', expected=2))
            cover.assert_not_called()
        self.assertEqual(before, (self.state_path.read_bytes(), self.plan_path.read_bytes()))
        self.assertFalse((self.variant / 'cover').exists())
        self.assertFalse((self.variant / 'previews/draft-v001').exists())

    def test_live_draft_rejects_staged_component_drift_without_writes(self):
        self.update('ANIMATION_PLAN.md', status='approved')
        self.install()
        self.mount_marker()
        (self.asset / 'marker.svg').write_bytes(b'<svg viewBox="0 0 2 2"><path d="M0 0h2v2z"/></svg>')
        before = self.state_path.read_bytes(), self.plan_path.read_bytes()
        with self.card_reads(1), mock.patch.object(cli, 'prepare_draft_cover') as cover:
            self.assertIn('same_version_hash_mismatch', self.call('preview', 'register', expected=2))
            cover.assert_not_called()
        self.assertEqual(before, (self.state_path.read_bytes(), self.plan_path.read_bytes()))
        self.assertFalse((self.variant / 'vendor/designs').exists())
        self.assertFalse((self.variant / 'cover').exists())

    def sampled(self, request, *args):
        if 'evidence_dir' in request:
            return V370CliTest.sampled(self, request, *args)
        return {'samples': [{'time': 0, 'ready': True, 'texts': [], 'rhythm_candidates': [], 'carry': []}],
                'timeline': [], 'unverified': [], 'boundaries': []}

    def test_frozen_plan_review_critic_and_memory_work_without_the_card_root(self):
        self.update('ANIMATION_PLAN.md', status='approved')
        self.install()
        self.mount_marker()
        self.register_plan()
        self.call('preview', 'accept', self.target)
        self.cards.rename(self.root / 'moved-cards')
        with self.card_reads(0), mock.patch.object(cli.visual_diagnostics, 'probe', side_effect=self.sampled):
            self.assertFalse(json.loads(self.call('plan', 'refresh'))['changed'])
            self.assertEqual('diagnostic_only', json.loads(self.call('plan', 'check'))['status'])
            self.install()
            self.call('preview', 'accept', self.target)
            self.call('preview', 'open', self.target, '--no-open')
            self.assertTrue(json.loads(self.call('text', 'check', '--target', self.target))['ok'])
            diagnostic = json.loads(self.call('preview', 'diagnose', self.target, '--browser', 'fixture-browser'))
            self.assertEqual('diagnostic_only', diagnostic['status'])
            self.assertEqual(['ANIMATION_PLAN.md'], diagnostic['cross_version_differences'])
            diff = self.call('preview', 'diff', self.target, '--compatible', '--scene', 'S01', '--note', 'Same scene')
            self.assertTrue(json.loads(diff)['compatible'])
            draft = self.call('preview', 'register')
            self.assertEqual('draft-v001', draft)
            round_ = json.loads(self.call('critic', 'round', draft, '--browser', 'fixture-browser'))
            self.assertEqual(draft, round_['draft_id'])
            retro = json.loads(self.call('retro', 'open', draft, '--browser', 'fixture-browser'))
            self.assertTrue(Path(retro['path']).is_file())
            _, record, frames, _ = cli.work_memory.segment_frames(cli, self.variant, draft, 'S01')
            self.assertEqual(self.card_id, record['line'])
            self.assertTrue(frames)

    def test_design_update_preserves_old_plan_and_refreshes_private_sample_offline(self):
        frame = self.root / 'frame.png'
        Image.new('RGB', (32, 18), 'white').save(frame)
        sample = visual_memory.store_entry(self.root, 'sample', {'id': 'example·S01', 'line': self.card_id},
            self.root, [{'path': frame.name, 'sha256': cli.file_sha256(frame), 'time': 0}])
        text = self.plan_path.read_text().replace('**参考机制：** persistent-anchor', '**参考机制：** ' + sample['id'])
        self.plan_path.write_text(text)
        self.call('plan', 'refresh')
        path = self.register_plan()
        old_digest = cli.read_frontmatter(path)['reviewed_design_files_sha256']
        self.call('preview', 'accept', self.target)
        self.card['version'] += 1
        cli.write_json(self.card_file, self.card)
        with self.card_reads(1):
            self.call('variant', 'design-update')
        self.cards.rename(self.root / 'moved-cards')
        with self.card_reads(0):
            cli.checked_preview(self.variant, self.target)
            refreshed = json.loads(self.call('plan', 'refresh'))
            self.assertTrue(refreshed['changed'])
            meta = cli.read_frontmatter(self.plan_path)
            self.assertEqual(self.card['version'], meta['line']['version'])
            self.assertNotIn('design_live', meta)
            frozen = visual_memory.frozen(self.variant / f"reference-memory/{meta['revision']}", meta['reference_memory_sha256'])
            self.assertEqual(sample['id'], frozen['references'][0]['id'])
            previous = self.variant / 'vendor/designs' / old_digest
            previous.rename(previous.with_name('removed-snapshot'))
            with self.assertRaisesRegex(cli.HarnessError, 'Frozen card snapshot.*missing or invalid'):
                cli.checked_preview(self.variant, self.target)


if __name__ == '__main__':
    unittest.main()
