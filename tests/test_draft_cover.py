from contextlib import redirect_stderr
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import test_work_cli as fixtures
import cover

cli = fixtures.WORK_CLI


class DraftCoverTest(unittest.TestCase):
    def test_preparation_reuses_cover_and_failure_does_not_touch_video(self):
        with tempfile.TemporaryDirectory() as tmp:
            variant = Path(tmp)
            video = variant / 'video.mp4'; video.write_bytes(b'unchanged video')
            font = variant / 'font.ttf'; font.write_bytes(b'font')
            logo = variant / 'logo.svg'; logo.write_text('<svg/>')
            ref = lambda path: {'path': str(path), 'sha256': cover.digest(path.read_bytes())}
            state = {'design_snapshot': {'id': 'math'}, 'design_values': {'cover.enabled': True},
                     'account': 'a', 'cover_title': 'Chosen title',
                     'cover_recipe': {'width': 640, 'height': 360, 'font': ref(font), 'logo': ref(logo)}}
            def screenshot(command, **kwargs):
                (Path(command[2]) / 'cover.png').write_bytes(b'PNG fixture')
            with patch.object(cover.subprocess, 'run', side_effect=screenshot) as render, patch.object(cli, 'write_variant'):
                cli.prepare_draft_cover(variant, state)
                first = state['cover_id']
                cli.prepare_draft_cover(variant, state)
                self.assertEqual(1, render.call_count)
                self.assertEqual(first, state['cover_id'])
                font.write_bytes(b'changed font')
                with redirect_stderr(io.StringIO()) as error:
                    cli.prepare_draft_cover(variant, state)
                self.assertIn('Cover incomplete', error.getvalue())
                self.assertIn('font', state['cover_issue'])
                self.assertNotIn('current_cover', state)
            self.assertEqual(b'unchanged video', video.read_bytes())

    def test_legacy_disabled_and_missing_title(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(cover, 'render') as render, patch.object(cli, 'write_variant'):
            for state in ({}, {'design_snapshot': {'id': 'math'}, 'design_values': {'cover.enabled': False}}):
                cli.prepare_draft_cover(Path(tmp), state)
                self.assertNotIn('cover_issue', state)
            state = {'design_snapshot': {'id': 'math'}}
            with redirect_stderr(io.StringIO()):
                cli.prepare_draft_cover(Path(tmp), state)
            self.assertIn('title is not adopted', state['cover_issue'])
            render.assert_not_called()

    def test_generated_status_disabled_and_current_cover_conflict(self):
        with tempfile.TemporaryDirectory() as tmp, redirect_stderr(io.StringIO()) as reports:
            work = Path(tmp).resolve()
            variant = work / 'variants/main'
            variant.mkdir(parents=True)
            document = work / 'WORK.md'
            document.write_text('# Fixture\n')
            state = {'design_values': {'cover.mode': 'generated'}}
            cli.prepare_draft_cover(variant, state, work=work)
            self.assertEqual('pending', state['generated_cover_status'])
            document.write_text('- 封面：`cover.png`\n')
            cli.prepare_draft_cover(variant, state, work=work)
            self.assertEqual('invalid', state['generated_cover_status'])
            self.assertIn('cover_issue', state)
            (work / 'cover.png').write_bytes(b'image')
            cli.prepare_draft_cover(variant, state, work=work)
            self.assertEqual('ready', state['generated_cover_status'])
            self.assertEqual('cover.png', state['generated_covers'][0]['source'])
            state['design_values']['cover.enabled'] = False
            cli.prepare_draft_cover(variant, state, work=work)
            self.assertEqual({'cover_mode': 'generated'}, cli._expected_draft_cover_meta(state))
            self.assertNotIn('generated_covers', state)
            self.assertNotIn('Cover incomplete', reports.getvalue())
            state['current_cover'] = 'cover.png'
            with self.assertRaisesRegex(cli.HarnessError, 'current_cover'):
                cli.prepare_draft_cover(variant, state, work=work)
            with self.assertRaisesRegex(cli.HarnessError, 'cover render'):
                cli.render_variant_cover(variant, state, 'Fixture')

    def test_refresh_clears_generated_activity_and_keeps_accepted_receipts(self):
        accepted = [{'file': 'cover.png', 'source': 'cover.png', 'sha256': 'a' * 64}]
        receipt = {'cover_mode': 'generated', 'generated_covers': accepted}
        state = {'cover': {'mode': 'generated', 'enabled': True}, 'design_values': {'cover.mode': 'generated'},
                 'generated_covers': accepted, 'generated_cover_status': 'invalid', 'cover_issue': 'fixture',
                 'accepted_generated_covers': accepted, 'draft_acceptance': receipt}
        cli.refresh_card_values(state, cli.designs.require('stage-full'))
        self.assertEqual({'enabled': True}, state['cover'])
        for field in ('generated_covers', 'generated_cover_status', 'cover_issue'):
            self.assertNotIn(field, state)
        self.assertEqual(accepted, state['accepted_generated_covers'])
        self.assertEqual(receipt, state['draft_acceptance'])
