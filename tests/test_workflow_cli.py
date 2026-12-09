from contextlib import redirect_stderr, redirect_stdout
import io
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch
import test_work_cli as fixtures
cli = fixtures.WORK_CLI


class WorkflowCliTest(unittest.TestCase):
    setUp = fixtures.WorkCliTest.setUp
    tearDown = fixtures.WorkCliTest.tearDown
    invoke = fixtures.WorkCliTest.invoke
    new_work = fixtures.WorkCliTest.new_work
    prepare_preview = fixtures.WorkCliTest.prepare_preview
    update_frontmatter = staticmethod(fixtures.WorkCliTest.update_frontmatter)

    def test_disabled_gates_progress_exact_draft_and_keep_script_content(self):
        identity, work = self.new_work()
        draft = self.prepare_preview(work)
        variant = work / 'variants/main'
        script = cli.input_path(variant, 'SCRIPT.md')
        self.update_frontmatter(script, approval='pending')
        self.update_frontmatter(variant / 'ANIMATION_PLAN.md', status='draft')
        before = cli.document_body(script)
        config = self.root / 'workflow.json'
        config.write_text(json.dumps({'human_confirmation': {'script': False, 'plan': False, 'draft': False}}))
        self.invoke('workflow', 'put', '--layer', 'work', '--file', str(config))
        preview = self.invoke('preview', 'register', str(draft))
        state = cli.read_json(variant / 'variant.yaml')
        self.assertEqual(preview, state['accepted_preview'])
        self.assertEqual(before, cli.document_body(script))
        self.assertEqual(state['script_revision'], state['accepted_script_revision'])
        config.write_text(json.dumps({'human_confirmation': {'script': False}}))
        error = self.invoke('workflow', 'put', '--layer', 'variant', '--file', str(config), expected=2)
        self.assertIn('Shared Script',error)
        files = json.loads(self.invoke('workflow','stage','plan'))['files']
        self.assertTrue(files)
        self.assertFalse(any('writing' in path for path in files))

    def test_advance_binds_exact_bytes_and_does_not_edit_script_or_plan(self):
        identity, work = self.new_work()
        self.prepare_preview(work)
        variant = work / 'variants/main'
        for stage, target in [('script', cli.input_path(variant, 'SCRIPT.md')),
                              ('plan', variant / 'ANIMATION_PLAN.md')]:
            before = target.read_bytes()
            digest = cli.file_sha256(target)
            result = json.loads(self.invoke('workflow', 'advance', stage, '--sha256', digest))
            self.assertEqual('advanced', result['status'])
            self.assertEqual('unchanged', json.loads(self.invoke('workflow', 'advance', stage, '--sha256', digest))['status'])
            self.assertEqual(before, target.read_bytes())
            state = cli.read_json(variant / 'variant.yaml')
            self.assertTrue(cli.confirmed_input(variant, state, stage))
            target.write_bytes(before + b'\nChanged input\n')
            self.assertFalse(cli.confirmed_input(variant, state, stage))
            self.assertIn('Input changed', self.invoke('workflow', 'advance', stage, '--sha256', digest, expected=2))

    def invoke_raw(self, *arguments: str, expected: int = 0) -> str:
        stdout, stderr = io.StringIO(), io.StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            result = cli.main(list(arguments), root=self.root)
        self.assertEqual(expected, result, stderr.getvalue())
        return stdout.getvalue() if result == 0 else stderr.getvalue()

    def test_zero_variant_work_stages_and_multi_variant_disambiguation(self):
        cli.account_service(self.root).put('series', 'demo', {'name': 'Demo'})
        cli.account_service(self.root).put_rules('demo', '# Series Rules\n')
        work_id = self.invoke_raw('new', 'Zero Variant Work', '--workflow', 'hyperframes_video',
                                  '--purpose', 'standard', '--series', 'demo').strip()
        work = cli.locate_work(self.root, work_id)[0]
        self.assertEqual([], cli.variant_paths(work))
        rel_work = work.relative_to(self.root).as_posix()
        rel_rules = (self.root / 'works/demo/AGENTS.md').relative_to(self.root).as_posix()

        # Install a subset of skills to verify active_skills filtering.
        for name in ('hermes-media-download', 'dbs-resonate', 'dbs-title-cover-intro', 'hyperframes-core'):
            skill_file = self.root / '.agents/skills' / name / 'SKILL.md'
            skill_file.parent.mkdir(parents=True, exist_ok=True)
            skill_file.write_text('---\nname: ' + name + '\n---\n', encoding='utf-8')

        research = json.loads(self.invoke('--work', work_id, 'workflow', 'stage', 'research'))
        self.assertEqual([
            '.studio/spec/creative.md',
            '.studio/spec/hyperframes-research.md',
            rel_rules,
            f'{rel_work}/source.md',
            f'{rel_work}/shared/RESEARCH.md',
            f'{rel_work}/shared/SCRIPT.md',
        ], research['read_files'])
        self.assertEqual(['hermes-media-download'], research['active_skills'])
        self.assertEqual([f'{rel_work}/shared/RESEARCH.md', f'{rel_work}/materials/'], research['write_targets'])

        script = json.loads(self.invoke('--work', work_id, 'workflow', 'stage', 'script'))
        self.assertEqual([
            '.studio/spec/creative.md',
            rel_rules,
            f'{rel_work}/shared/RESEARCH.md',
            f'{rel_work}/shared/SCRIPT.md',
        ], script['read_files'])
        self.assertEqual([], script['active_skills'])  # tts not installed
        self.assertEqual([f'{rel_work}/shared/SCRIPT.md'], script['write_targets'])

        optimize = json.loads(self.invoke('--work', work_id, 'workflow', 'stage', 'optimize'))
        self.assertEqual(['.studio/spec/creative.md', rel_rules, f'{rel_work}/shared/SCRIPT.md'], optimize['read_files'])
        self.assertEqual(['dbs-resonate'], optimize['active_skills'])
        self.assertEqual([f'{rel_work}/shared/SCRIPT.md'], optimize['write_targets'])

        package_before = json.loads(self.invoke('--work', work_id, 'workflow', 'stage', 'package'))
        self.assertEqual([
            '.studio/spec/creative.md',
            rel_rules,
            f'{rel_work}/shared/SCRIPT.md',
            f'{rel_work}/shared/RESEARCH.md',
        ], package_before['read_files'])
        self.assertEqual(['dbs-title-cover-intro'], package_before['active_skills'])
        self.assertEqual([f'{rel_work}/PACKAGE.md'], package_before['write_targets'])

        (work / 'PACKAGE.md').write_text('# Package\n', encoding='utf-8')
        package_after = json.loads(self.invoke('--work', work_id, 'workflow', 'stage', 'package'))
        self.assertIn(f'{rel_work}/PACKAGE.md', package_after['read_files'])

        # show and put --layer work succeed with zero variants; variant stages and put --layer variant fail.
        shown = json.loads(self.invoke('--work', work_id, 'workflow', 'show'))
        self.assertIsNone(shown['variant_state']['status'])
        cfg = self.root / 'wf.json'
        cfg.write_text(json.dumps({'human_confirmation': {'plan': False}}), encoding='utf-8')
        self.invoke('--work', work_id, 'workflow', 'put', '--layer', 'work', '--file', str(cfg))
        self.assertIn('No current variant',
                      self.invoke('--work', work_id, 'workflow', 'put', '--layer', 'variant', '--file', str(cfg), expected=2))
        for stage in ('plan', 'draft', 'export'):
            self.assertIn('No current variant',
                          self.invoke('--work', work_id, 'workflow', 'stage', stage, expected=2))
        self.assertIn('Unknown variant: missing',
                      self.invoke('--work', work_id, '--variant', 'missing', 'workflow', 'stage', 'script', expected=2))

        # Multiple variants with no current selection must fail instead of guessing main.
        cli.account_service(self.root).put('account', 'a', {'name': 'A', 'design': 'stage-full'})
        cli.account_service(self.root).put('account', 'b', {'name': 'B', 'design': 'stage-full'})
        self.invoke('--work', work_id, 'variant', 'add', 'main', '--account', 'a')
        self.invoke('--work', work_id, 'variant', 'add', 'alt', '--account', 'b')
        (self.root / '.studio/.runtime/current-variant').unlink(missing_ok=True)
        self.assertIn('No current variant',
                      self.invoke('--work', work_id, 'workflow', 'stage', 'research', expected=2))

        # Variant stages work with explicit --variant and filter active_skills by installation.
        draft = json.loads(self.invoke('--work', work_id, '--variant', 'main', 'workflow', 'stage', 'draft'))
        self.assertIn('.studio/spec/runtime-interfaces.md', draft['read_files'])
        self.assertIn(f'{rel_work}/variants/main/ANIMATION_PLAN.md', draft['read_files'])
        self.assertEqual(['hyperframes-core'], draft['active_skills'])
        self.assertEqual([f'{rel_work}/variants/main/project/'], draft['write_targets'])

        export_stage = json.loads(self.invoke('--work', work_id, '--variant', 'main', 'workflow', 'stage', 'export'))
        self.assertIn('.studio/spec/hyperframes-final.md', export_stage['read_files'])
        self.assertIn(f'{rel_work}/PACKAGE.md', export_stage['read_files'])
        self.assertEqual([], export_stage['active_skills'])
        self.assertEqual([], export_stage['write_targets'])

    def test_history_map_recipes_lead_read_files_and_large_stage_outputs_raw_json(self):
        shutil.copyfile(fixtures.REPO / 'windows-npm.lock.json', self.root / 'windows-npm.lock.json')
        for rel in ('runtime/npm/node_modules/three/build/three.min.js',
                    'runtime/npm/node_modules/gsap/dist/gsap.min.js',
                    'runtime/npm/node_modules/gsap/dist/MotionPathPlugin.min.js'):
            stub = self.root / rel
            stub.parent.mkdir(parents=True, exist_ok=True)
            stub.write_text('// fixture\n', encoding='utf-8')
        work_id = self.invoke_raw('new', 'History Map Work', '--workflow', 'hyperframes_video',
                                  '--purpose', 'test', '--design', 'history-map', '--variant-id', 'main').strip()
        for stage in ('research', 'script'):
            data = json.loads(self.invoke('--work', work_id, '--variant', 'main', 'workflow', 'stage', stage))
            self.assertTrue(data['files'], f'Expected history-map stage files for {stage}')
            self.assertTrue(data['read_files'][0].endswith(f'history-map/stages/{stage}.md'))
            self.assertIn('.studio/spec/creative.md', data['read_files'])

        # >2000 bytes WITHOUT --json must still print complete JSON directly and write no report files.
        long_skills = [f'custom/skill-{i:03d}-' + ('x' * 60) + '.md' for i in range(40)]
        argv = ['--work', work_id, '--variant', 'main', 'workflow', 'stage', 'draft']
        for item in long_skills:
            argv.extend(['--skill', item])
        raw = self.invoke_raw(*argv)
        self.assertGreater(len(raw), 2000)
        parsed = json.loads(raw)
        self.assertNotIn('report_path', parsed)
        self.assertEqual(long_skills, parsed['files'])
        self.assertEqual(long_skills, parsed['read_files'][:len(long_skills)])
        self.assertIn('.studio/spec/runtime-interfaces.md', parsed['read_files'])
        reports_dir = self.root / '.studio/.runtime/reports'
        self.assertFalse(reports_dir.exists() and any(reports_dir.iterdir()))

    def test_external_work_root_outputs_canonical_absolute_paths(self):
        with tempfile.TemporaryDirectory() as external_tmp:
            external_root = Path(external_tmp).resolve()
            (external_root / 'works').mkdir()
            config = {'work_root': str(external_root), 'asset_root': str(external_root / 'asset-library/store')}
            env = {'HYPERFRAMES_AI_WORK_ROOT': str(external_root),
                   'HYPERFRAMES_AI_RESOLVED_CONFIG': json.dumps(config)}
            with patch.dict(os.environ, env):
                cli.account_service(self.root).put('series', 'ext', {'name': 'Ext'})
                cli.account_service(self.root).put_rules('ext', '# External Rules\n')
                work_id = self.invoke_raw('new', 'External Work', '--workflow', 'hyperframes_video',
                                          '--purpose', 'standard', '--series', 'ext').strip()
                work = cli.locate_work(self.root, work_id)[0].resolve()
                research = json.loads(self.invoke('--work', work_id, 'workflow', 'stage', 'research'))
                self.assertEqual('.studio/spec/creative.md', research['read_files'][0])
                self.assertEqual('.studio/spec/hyperframes-research.md', research['read_files'][1])
                self.assertEqual(str((external_root / 'works/ext/AGENTS.md').resolve()), research['read_files'][2])
                self.assertEqual(str(work / 'source.md'), research['read_files'][3])
                self.assertEqual(str(work / 'shared/RESEARCH.md'), research['read_files'][4])
                self.assertEqual([str(work / 'shared/RESEARCH.md'), str(work / 'materials') + '/'],
                                 research['write_targets'])


if __name__ == '__main__': unittest.main()
