from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / '.studio'))
import asset_contract
import component_harness
import designs
import design_snapshot
import lines


class SnapshotTests(unittest.TestCase):
    def test_snapshot_is_closed_and_reports_reference_and_owned_changes(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            card = designs.get('stage-full')
            card['references'] = ['common/3d-icon']
            own = root / 'stage-full'
            foreign = root / 'common/assets/3d-icon'
            own.mkdir()
            foreign.mkdir(parents=True)
            (own / 'design.json').write_text(json.dumps(card))
            (own / 'GUIDE.md').write_text('original guide')
            (foreign / 'asset.json').write_text('{}')
            (foreign / 'icon.svg').write_text('<svg/>')
            variant = root / 'variant'
            variant.mkdir()
            with patch.object(designs, 'require', return_value=card), \
                 patch.object(designs, 'card_path', side_effect=lambda identity: root / identity, create=True):
                receipt = design_snapshot.freeze(variant, 'stage-full')
                self.assertIsNone(design_snapshot.changes(receipt)['message'])
                (own / 'GUIDE.md').write_text('changed guide')
                (foreign / 'icon.svg').write_text('<svg><path/></svg>')
                change = design_snapshot.changes(receipt)
                self.assertEqual(['card/GUIDE.md', 'references/common/3d-icon/icon.svg'], change['files'])
                self.assertEqual(['common/3d-icon'], change['reinstall_assets'])
                self.assertIn('2 个文件、1 个引用资产', change['message'])
                design_snapshot.verify(variant / receipt['path'], receipt)
                newer = design_snapshot.freeze(variant, 'stage-full')
                self.assertNotEqual(receipt['path'], newer['path'])
                design_snapshot.verify(variant / receipt['path'], receipt)
                (variant / receipt['path'] / 'card/GUIDE.md').write_text('tampered')
                with self.assertRaisesRegex(ValueError, 'Frozen card files changed'):
                    design_snapshot.verify(variant / receipt['path'], receipt)

    def test_snapshot_skips_study_and_dot_entries(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            card = designs.get('stage-full')
            card['references'] = []
            own = root / 'stage-full'
            own.mkdir()
            (own / 'design.json').write_text(json.dumps(card))
            (own / 'GUIDE.md').write_text('original guide')
            (own / 'study').mkdir()
            (own / 'study/notes.md').write_text('notes')
            (own / '.git').mkdir()
            (own / '.git/HEAD').write_text('ref: refs/heads/main')
            (own / '__pycache__').mkdir()
            (own / '__pycache__/x.pyc').write_text('bytecode')
            variant = root / 'variant'
            variant.mkdir()
            with patch.object(designs, 'require', return_value=card), \
                 patch.object(designs, 'card_path', side_effect=lambda identity: root / identity, create=True):
                receipt = design_snapshot.freeze(variant, 'stage-full')
                ignored = ('card/study/', 'card/.git/', 'card/__pycache__/')
                self.assertFalse([name for name in receipt['files'] if name.startswith(ignored)])
                (own / 'study/notes.md').write_text('changed notes')
                self.assertIsNone(design_snapshot.changes(receipt)['message'])
                (own / 'GUIDE.md').write_text('changed guide')
                self.assertIsNotNone(design_snapshot.changes(receipt)['message'])

    def test_json_only_legacy_snapshot_does_not_consult_catalog(self):
        card = designs.get('stage-full')
        state = {'line': {'id': card['id'], 'version': card['version']},
                 'design_snapshot': card, 'design_sha256': lines.card_digest(card)}
        with patch.object(designs, 'catalog', side_effect=AssertionError('must remain offline')):
            self.assertEqual(card, lines.frozen(state))

    def test_snapshot_rejects_linked_card(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / 'outside').write_text('private')
            directory = root / 'card'
            directory.mkdir()
            (directory / 'leak').symlink_to(root / 'outside')
            with patch.object(designs, 'require', return_value={'id': 'card'}), \
                 patch.object(designs, 'card_path', return_value=directory, create=True):
                with self.assertRaisesRegex(ValueError, 'links'):
                    design_snapshot.inventory('card')


    @unittest.skipUnless(os.name == 'posix', 'Descriptor-relative reads and FIFO are POSIX')
    def test_stage_rejects_entries_replaced_during_read(self):
        card = designs.get('stage-full')
        for replacement in ('directory', 'file', 'symlink', 'hardlink', 'fifo'):
            with self.subTest(replacement=replacement), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                directory = root / card['id']
                nested = directory / 'assets/nested'
                nested.mkdir(parents=True)
                target = nested / 'read.txt'
                target.write_text('identical bytes')
                outside = root / 'outside.txt'
                outside.write_text('identical bytes')
                (directory / 'design.json').write_text(json.dumps(card))
                real_open = os.open
                swaps = []

                def open_entry(name, flags, *args, **kwargs):
                    if not swaps and replacement == 'directory' and name == 'design.json':
                        # The inner file has already been read from the old parent descriptor.
                        nested.rename(root / 'previous')
                        shutil.copytree(root / 'previous', nested)
                        swaps.append(name)
                    if not swaps and replacement != 'directory' and name == 'read.txt':
                        target.rename(root / 'previous')
                        if replacement == 'file':
                            target.write_bytes(outside.read_bytes())
                        elif replacement == 'symlink':
                            target.symlink_to(outside)
                        elif replacement == 'hardlink':
                            target.hardlink_to(outside)
                        else:
                            os.mkfifo(target)
                            # A regression fails here before it can block the test runner.
                            self.assertTrue(flags & os.O_NONBLOCK)
                        swaps.append(name)
                    return real_open(name, flags, *args, **kwargs)

                with patch.object(designs, 'card_path', return_value=directory), \
                        patch.object(design_snapshot.os, 'open', side_effect=open_entry):
                    with self.assertRaisesRegex(ValueError, 'links|non-regular'):
                        design_snapshot.stage(card['id'])
                self.assertEqual(1, len(swaps))

    def test_stage_closes_reference_bytes_and_hashes_match_package_closure(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            card = designs.get('stage-full')
            card['references'] = ['fixture-material/marker']
            source = root / card['id']
            source.mkdir()
            (source / 'design.json').write_text(json.dumps(card))
            (source / 'GUIDE.md').write_bytes(b'original guide')
            asset = root / 'fixture-material/assets/marker'
            asset.mkdir(parents=True)
            (asset / 'asset.json').write_text(json.dumps({'schema_version': 1, 'id': 'marker', 'version': 1,
                                                          'kind': 'media', 'entry': 'marker.svg'}))
            (asset / 'marker.svg').write_text('<svg viewBox="0 0 1 1"><path d="M0 0h1v1z"/></svg>')
            (asset / 'unused.txt').write_text('outside the dependency closure')
            ref = card['references'][0]
            disk = asset_contract.validate_card_asset(asset, expected_id='marker')
            package = asset_contract.freeze_source(asset, root / 'package', card_ref=ref)
            with patch.object(designs, 'card_path', side_effect=lambda identity: root / identity):
                staged = design_snapshot.stage(card['id'])
            prefix = 'references/' + ref + '/'
            self.assertIn(prefix + 'unused.txt', staged['payloads'])
            self.assertNotIn('unused.txt', disk['files'])
            projected = asset_contract.staged_card_asset_info(staged['payloads'], prefix, expected_id='marker')
            self.assertEqual(disk, projected)
            hashes = json.loads((root / 'package/HASHES.json').read_text())
            self.assertEqual(hashes['package_sha256'], projected['content_sha256'])
            self.assertEqual(package['package_sha256'], projected['content_sha256'])
            with self.assertRaises(TypeError):
                staged['payloads']['card/GUIDE.md'] = b'changed'

            (source / 'GUIDE.md').write_bytes(b'changed guide')
            (asset / 'marker.svg').write_text('<svg viewBox="0 0 2 2"/>')
            project = root / 'project'
            project.mkdir()
            lock = {'schema_version': 2, 'algorithm': component_harness.PACKAGE_ALGORITHM,
                    'components': [{'card_ref': ref, 'component_ref': package['component_ref'],
                                    'work_package_sha256': package['package_sha256']}]}
            lock_path = project / 'COMPONENT_LOCK.json'
            lock_path.write_text(json.dumps(lock))
            variant = root / 'variant'
            variant.mkdir()
            with patch.object(designs, 'card_path', side_effect=AssertionError('staged operations must be offline')):
                receipt = design_snapshot.freeze_staged(variant, staged)
                frozen = variant / receipt['path']
                self.assertEqual(staged['digest'], design_snapshot.receipt_digest(receipt))
                self.assertEqual(receipt, design_snapshot.load_verified_by_digest(variant, staged['digest']))
                self.assertEqual(b'original guide', (frozen / 'card/GUIDE.md').read_bytes())
                for kwargs in ({'staged': staged}, {'frozen_dir': frozen, 'receipt': receipt}):
                    self.assertEqual({'blocking': [], 'advisory': []}, component_harness.component_drift(project, **kwargs))
                lock['components'][0]['component_ref'] = ref + '@v2'
                lock_path.write_text(json.dumps(lock))
                drift = component_harness.component_drift(project, staged=staged)
                self.assertEqual('installed_newer_than_card', drift['blocking'][0]['kind'])
                lock['components'][0]['component_ref'] = ref + '@v1'
                lock['components'][0]['work_package_sha256'] = '0' * 64
                lock_path.write_text(json.dumps(lock))
                drift = component_harness.component_drift(project, staged=staged)
                self.assertEqual('same_version_hash_mismatch', drift['blocking'][0]['kind'])

            for field in ('design', 'references'):
                altered = deepcopy(receipt)
                altered[field].clear()
                with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'Frozen card'):
                    design_snapshot.verify(frozen, altered)
            changed_svg = frozen / prefix / 'marker.svg'
            saved_svg = changed_svg.read_bytes()
            changed_svg.write_bytes(b'tampered')
            with self.assertRaisesRegex(ValueError, 'Frozen card files changed'):
                design_snapshot.verify(frozen, receipt)
            changed_svg.write_bytes(saved_svg)
            card_file = frozen / 'card/design.json'
            card_file.write_bytes(card_file.read_bytes() + b' ')
            with self.assertRaisesRegex(ValueError, 'Frozen card files changed'):
                design_snapshot.verify(frozen, receipt)
            # Adding a reference path to the tree and the file map still requires a declaration.
            card_file.write_bytes(staged['payloads']['card/design.json'])
            extra = 'references/other/marker/asset.json'
            (frozen / extra).parent.mkdir(parents=True)
            (frozen / extra).write_bytes(b'{}')
            altered = deepcopy(receipt)
            altered['files'][extra] = hashlib.sha256(b'{}').hexdigest()
            with self.assertRaisesRegex(ValueError, 'Frozen card references changed'):
                design_snapshot.verify(frozen, altered)


if __name__ == '__main__':
    unittest.main()
