"""Physical launcher tests against isolated WorkStore and release-shaped roots."""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import shlex
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from test_tts import PROVIDER

REPO = Path(__file__).resolve().parents[1]
STUDIO = REPO / '.studio'
sys.path.insert(0, str(STUDIO))
import asset_contract
import asset_store
import component_harness
import lines
import windows_runtime as runtime


LOCKS = ('darwin-runtime.lock.json', 'windows-runtime.lock.json')
CARD = 'launcher-card'
REF = CARD + '/marker'
WORK_ID = 'launcher-work'
VARIANT_ID = 'sample'
BOUND = ('--work', WORK_ID, '--variant', VARIANT_ID)
NARRATION = '一段测试口播。'
SCRIPT = '<!-- scene-index:start -->\nIndex only\n<!-- scene-index:end -->\n<!-- P001 -->\n' + NARRATION + '\n'


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding='utf-8')


def write_json(path, data):
    write(path, json.dumps(data))


def document(path, metadata, body):
    write(path, '---\n' + json.dumps(metadata) + '\n---\n' + body)


def executable(path, body):
    write(path, '#!/bin/sh\n' + body + '\n')
    path.chmod(0o755)


def manifest(root):
    items = {}
    for path in (root, *sorted(root.rglob('*'))):
        info = path.lstat()
        items[path.relative_to(root).as_posix()] = (
            stat.S_IFMT(info.st_mode), info.st_size, info.st_mtime_ns, info.st_ino,
            os.readlink(path) if stat.S_ISLNK(info.st_mode) else None,
        )
    return items


class LauncherFixture:
    def __init__(self, base, lock_name, *, hot=False, cache=False, protection=None):
        self.base = base
        self.root, self.safe, self.output, self.protected = (base / name for name in ('tools', 'safe', 'output', 'protected'))
        self.safe.mkdir()
        self.output.mkdir()
        data = self.root if protection else base
        self.store, self.cards, self.assets = (data / name for name in ('workspace', 'cards', 'assets'))
        if protection == 'review':
            self.assets = self.root / 'asset-review/store'
        self.trees = (self.root, self.store, self.cards, self.assets)
        self.work = self.store / 'works/fixtures' / WORK_ID
        self.variant = self.work / 'variants' / VARIANT_ID
        self.script = self.variant / 'SCRIPT.md'
        self.project = self.variant / 'project'
        self.lock = self.root / '.studio/.runtime/tool.lock'
        self.cache = self.lock.parent / 'cache'
        self.report = self.output / 'report.txt'
        self.count = self.output / 'provider-count.txt'
        self.env = {key: value for key, value in os.environ.items()
                    if not key.startswith(('HYPERFRAMES_', 'GIT_', 'PYTHON'))
                    and key not in {'SESSION_DIR', 'TMPDIR', 'TEMP', 'TMP', 'NODE_OPTIONS'}}
        self.env.update(TMPDIR=str(self.safe), PYTHONUTF8='1')

        for path in STUDIO.glob('*.py'):
            target = self.root / '.studio' / path.name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, target)
        for name in ('AGENTS.md', 'behavior-changes.yaml', 'lines.yaml', 'mechanisms.yaml', 'settings.yaml', 'windows_node.cjs'):
            shutil.copyfile(STUDIO / name, self.root / '.studio' / name)
        shutil.copyfile(STUDIO / 'templates/work-macos.sh', self.root / 'work')
        interpreter = self.root / 'runtime/python/bin/python3'
        if protection == 'acceptance':
            executable(interpreter, f'exec {shlex.quote(sys.executable)} "$@"')
        else:
            interpreter.parent.mkdir(parents=True)
            interpreter.symlink_to(sys.executable)

        lock = runtime.read_json(REPO / lock_name)
        write_json(self.root / '.release.json', {'release': 'local-fixture', 'channel': 'local', 'target': lock['target']})
        shutil.copyfile(REPO / lock_name, self.root / lock_name)
        config = {'work_root': str(self.store), 'design_root': str(self.cards), 'asset_root': str(self.assets)}
        if protection:
            (self.protected / 'tmp').mkdir(parents=True)
            write(self.protected / 'sample.txt', 'protected')
            write(self.protected / 'tmp/sample.txt', 'protected temporary parent')
            self.env.update(TMPDIR=str(self.protected / 'tmp'), TEMP=str(self.safe))
        if protection == 'review':
            sources = self.assets.parent / 'sources'
            sources.mkdir(parents=True)
            config.update(review=True, review_protected_roots=[str(self.protected)],
                          asset_review_root=str(self.assets.parent), asset_source_roots=[str(sources)])
            write_json(self.store / '.runtime/review.json', {'mode': 'review', 'review_id': self.store.name})
        if protection == 'acceptance':
            sources = self.root / 'sources'
            sources.mkdir()
            (self.root / 'exports').mkdir()
            config.update(review=False, acceptance_protected_roots=[str(self.protected)],
                          asset_source_roots=[str(sources)], export_root=str(self.root / 'exports'))
        write_json(self.lock.parent / 'local.json', config)
        self.lock.touch()
        if cache:
            self.cache.mkdir()

        paths = runtime.runtime_paths(self.root)
        for path in paths.values():
            if path == paths['HYPERFRAMES_DIST']:
                path.mkdir(parents=True)
            else:
                write(path, 'fixture')
        for relative in lock.get('required_files', []):
            path = self.root / relative
            if not path.exists():
                write(path, 'fixture')
        versions = ' '.join(lock['versions'].values())
        for key in ('HYPERFRAMES_BROWSER_PATH', 'HYPERFRAMES_FFMPEG_PATH', 'HYPERFRAMES_FFPROBE_PATH'):
            executable(paths[key], 'echo ' + shlex.quote(versions + ' libx264 aac'))
        probe = self.output / 'node_fixture.py'
        write(probe, f"""import json, os
keys = ('TMPDIR', 'TMP', 'TEMP', 'HYPERFRAMES_EXTRACT_CACHE_DIR', 'PUPPETEER_CACHE_DIR')
values = {{key: os.environ.get(key) for key in keys}}
values['exists'] = os.path.isdir(values['TMPDIR'] or '')
with open({str(self.report)!r}, 'a', encoding='utf-8') as out:
    out.write(json.dumps(values) + '\\n')
print({versions!r})
""")
        executable(paths['HYPERFRAMES_NODE'], f'exec {shlex.quote(sys.executable)} -I -B {shlex.quote(str(probe))}')

        asset = self.cards / CARD / 'assets/marker'
        write_json(asset.parent.parent / 'design.json', {'id': CARD, 'version': 1, 'type': 'material',
                                                         'assets': {'directory': 'assets'}, 'runtime': {}})
        write_json(asset / 'asset.json', {'schema_version': 1, 'id': 'marker', 'version': 1,
                                         'kind': 'media', 'entry': 'marker.svg'})
        write(asset / 'marker.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>')
        asset_store.pack_source(self.assets, asset)
        frozen = base / 'frozen-asset'
        ref = asset_contract.freeze_source(asset, frozen, card_ref=REF)['component_ref']
        self.project.mkdir(parents=True)
        component_harness.install_component(frozen, self.project, {'schema_version': 3, 'component_ref': ref,
                                            'scene': 'S01', 'usage': {'role': 'auxiliary', 'required': True}},
                                            expected_ref=ref)
        installed = runtime.read_json(self.project / 'COMPONENT_LOCK.json')['components'][0]
        write(self.project / 'index.html', '<html><body><main>Fixture</main><img src="'
              + installed['vendor_path'] + '/marker.svg"></body></html>')
        write_json(self.project / 'project-config.json', {'snapshot_dependencies': []})
        document(self.work / 'WORK.md', {'id': WORK_ID, 'workflow': 'hyperframes_video', 'title': 'Launcher fixture'}, '')
        document(self.script, {'revision': 1, 'approval': 'approved'}, SCRIPT)
        document(self.variant / 'ANIMATION_PLAN.md', {'revision': 1, 'plan_format': '3.5.2'}, '## S01 Fixture\n')
        card = {'id': CARD, 'version': 1, 'mode': 'explainer', 'stages': {'plan': []}}
        write_json(self.variant / 'variant.yaml', {'id': VARIANT_ID, 'mode': 'explainer', 'design_snapshot': card,
                                                   'line': {'id': CARD, 'version': 1}, 'design_sha256': lines.card_digest(card)})
        if hot:
            write_json(self.store / '.runtime/contexts/default.json', {'work': WORK_ID, 'variant': VARIANT_ID})
            for path in self.work_lock_paths():
                write(self.store / path, '')
            write(self.store / '.runtime/catalog.lock', '')

        provider = self.output / 'provider.py'
        write(provider, f"with open({str(self.count)!r}, 'a', encoding='utf-8') as count:\n    count.write('call\\n')\n" + PROVIDER)
        self.provider_config = self.output / 'provider.json'
        write_json(self.provider_config, {'provider': 'script', 'model': 'fixture',
                                          'command': [sys.executable, str(provider)]})

    def work_lock_paths(self):
        return {'.runtime/operations.lock', (self.work / '.runtime/operation.lock').relative_to(self.store).as_posix(),
                (self.variant / '.runtime/operation.lock').relative_to(self.store).as_posix()}

    def install_hook(self, module, code):
        path = self.root / '.studio' / (module + '.py')
        entry = '\nif __name__ == "__main__":'
        text = path.read_text(encoding='utf-8')
        assert text.count(entry) == 1
        write(path, text.replace(entry, '\n' + code + '\n' + entry))

    def seed_warning(self):
        # Card discovery on this baseline cannot emit warnings. Keep its real scan and
        # inject a fixture diagnostic at the audit API to exercise doctor's count handling.
        write(self.cards / CARD / 'audit-warning.txt', 'synthetic audit warning')
        path = self.root / '.studio/asset_store.py'
        with path.open('a', encoding='utf-8') as stream:
            stream.write(f"""
_fixture_discover = discover_components
def discover_components(*args, **kwargs):
    result = _fixture_discover(*args, **kwargs)
    if kwargs.get('audit') and any(row['component_ref'] == {REF!r} for row in result['assets']):
        marker = Path({str(self.cards / CARD / 'audit-warning.txt')!r})
        warning = {{'path': str(marker), 'code': marker.read_text().strip()}}
        result['warnings'].append(warning)
        result['audit']['warning_count'] = len(result['warnings'])
    return result
""")

    def run(self, *argv, env=None):
        return subprocess.run(['sh', 'work', *argv], cwd=self.root, env=self.env if env is None else env,
                              capture_output=True, encoding='utf-8', timeout=10)

    def records(self):
        return [json.loads(line) for line in self.report.read_text(encoding='utf-8').splitlines()]

    def snapshot(self):
        return tuple(manifest(root) for root in self.trees)

    def tts(self, *options):
        return self.run(*BOUND, 'tts', 'generate', '--config', str(self.provider_config), *options, '--json')

    def calls(self):
        return len(self.count.read_text().splitlines()) if self.count.exists() else 0


@contextmanager
def unwritable_directories(roots):
    permissions = {}
    try:
        for root in roots:
            for path in (root, *root.rglob('*')):
                if not path.is_symlink() and path.is_dir():
                    mode = stat.S_IMODE(path.stat().st_mode)
                    permissions[path] = mode
                    path.chmod(mode & ~0o222)
        yield
    finally:
        for path, mode in permissions.items():
            path.chmod(mode)


@unittest.skipUnless(os.name == 'posix', 'Exercises the physical POSIX shell launcher')
class LauncherReadonlyTest(unittest.TestCase):
    def fixture(self, lock=LOCKS[0], **kwargs):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        return LauncherFixture(Path(temporary.name).resolve(), lock, **kwargs)

    def successful_json(self, result):
        self.assertEqual(0, result.returncode, result.stderr)
        return json.loads(result.stdout)

    def check_probe(self, fixture, parent):
        records = fixture.records()
        self.assertTrue(records)
        directory = Path(records[0]['TMPDIR'])
        self.assertEqual(parent.resolve(), directory.parent)
        self.assertTrue(directory.name.startswith('work-ro-'))
        for row in records:
            self.assertTrue(row.pop('exists'))
            self.assertEqual({str(directory)}, set(row.values()))
        self.assertTrue(all(not directory.is_relative_to(root) for root in fixture.trees))
        self.assertFalse(directory.exists())

    def check_readonly_commands(self, fixture, hot):
        globals_ = [('doctor',), ('root', 'show', '--json'), ('status', '--json'), ('list', '--json'),
                    ('current', '--json'), ('design', 'root', '--json'), ('design', 'list', '--json'),
                    ('design', 'validate', '--json'), ('component', 'list', '--audit', '--json'),
                    ('component', 'trace', '--design', CARD, '--json')]
        bound = [('status', '--json'), ('workflow', 'show', '--json'), ('workflow', 'stage', 'plan', '--json'),
                 ('script', 'text'), ('plan', 'check', '--json'), ('component', 'verify', '--json')]
        for argv in [*globals_, *(BOUND + command for command in bound)]:
            with self.subTest(argv=argv):
                before = fixture.snapshot()
                result = fixture.run(*argv)
                self.assertEqual(before, fixture.snapshot())
                if not hot and argv in {('status', '--json'), ('current', '--json')}:
                    self.assertEqual(2, result.returncode, result.stderr)
                    self.assertIn('No current work', result.stderr)
                    continue
                if argv == BOUND + ('script', 'text'):
                    self.assertEqual(0, result.returncode, result.stderr)
                    self.assertEqual(NARRATION + '\n', result.stdout)
                    continue
                data = self.successful_json(result)
                if argv == ('doctor',):
                    vcs = data['design_root_vcs']
                    self.assertEqual((str(fixture.cards), True, True, None),
                                     tuple(vcs[key] for key in ('design_root', 'configured', 'exists', 'error')))
                    self.assertEqual({'warning_count': 1, 'error_count': 0}, data['asset_audit'])
                    self.check_probe(fixture, fixture.safe)
                    fixture.report.unlink()
                elif argv == ('list', '--json'):
                    self.assertEqual([WORK_ID], [row['id'] for row in data])
                elif argv == ('design', 'list', '--json'):
                    self.assertEqual([(CARD, REF)], [(row['id'], asset['id']) for row in data for asset in row['assets']])
                elif argv[:2] == ('component', 'list'):
                    self.assertEqual([(CARD, REF)], [(row['card'], row['component_ref']) for row in data['assets']])
                elif argv[:2] == ('component', 'trace'):
                    self.assertEqual(CARD, data['design']['design'])
                    self.assertEqual([REF], [row['component_ref'] for row in data['design']['assets']])
                elif argv[-3:] == ('component', 'verify', '--json'):
                    self.assertEqual(1, len(data['components']))
        self.assertFalse(fixture.cache.exists())
        self.assertEqual(hot, (fixture.store / '.runtime').exists())

    def test_command_matrix_cold_and_hot(self):
        for lock in LOCKS:
            for hot in (False, True):
                with self.subTest(lock=lock, hot=hot):
                    fixture = self.fixture(lock, hot=hot)
                    fixture.seed_warning()
                    self.check_readonly_commands(fixture, hot)

    @unittest.skipIf(os.name == 'posix' and os.geteuid() == 0, 'Root bypasses directory permissions')
    def test_command_matrix_without_directory_write_permission(self):
        for lock in LOCKS:
            for hot in (False, True):
                with self.subTest(lock=lock, hot=hot):
                    fixture = self.fixture(lock, hot=hot)
                    fixture.seed_warning()
                    with unwritable_directories(fixture.trees):
                        self.check_readonly_commands(fixture, hot)

    def test_temp_rejects_inherited_protected_paths_and_allows_common_parent(self):
        for lock in LOCKS:
            fixture = self.fixture(lock)
            for offset in range(len(fixture.trees)):
                roots = fixture.trees[offset:] + fixture.trees[:offset]
                fixture.env.update(TMPDIR=str(roots[0] / 'tmp'), TEMP=str(roots[1] / 'tmp'), TMP=str(roots[2] / 'tmp'))
                for root in roots[:3]:
                    (root / 'tmp').mkdir(exist_ok=True)
                before = fixture.snapshot()
                self.successful_json(fixture.run('doctor'))
                self.check_probe(fixture, Path('/tmp'))
                self.assertEqual(before, fixture.snapshot())
                fixture.report.unlink()
            fixture.env.update(TMPDIR=str(fixture.base))
            before = fixture.snapshot()
            self.successful_json(fixture.run('doctor'))
            self.check_probe(fixture, fixture.base)
            self.assertEqual(before, fixture.snapshot())

    @unittest.skipIf(os.name == 'posix' and os.geteuid() == 0, 'Root bypasses directory permissions')
    def test_unwritable_temp_candidate_falls_back(self):
        for lock in LOCKS:
            fixture = self.fixture(lock)
            denied = fixture.base / 'denied'
            denied.mkdir()
            before = fixture.snapshot()
            with unwritable_directories([denied]):
                self.successful_json(fixture.run('doctor', env={**fixture.env, 'TMPDIR': str(denied), 'TEMP': str(fixture.safe)}))
            self.check_probe(fixture, fixture.safe)
            self.assertEqual(before, fixture.snapshot())

    def test_no_available_tempdir_fails_closed(self):
        for lock in LOCKS:
            fixture = self.fixture(lock)
            fixture.install_hook('windows_runtime', "def deny_temp(*args, **kwargs):\n"
                                 "    raise PermissionError('fixture denies every temp creation')\n"
                                 "tempfile.mkdtemp = deny_temp\n")
            before = fixture.snapshot()
            result = fixture.run('doctor')
            self.assertEqual(1, result.returncode, result.stderr)
            self.assertIn('No writable temporary directory outside protected roots', result.stderr)
            self.assertFalse(fixture.report.exists())
            self.assertEqual(before, fixture.snapshot())

    def test_declared_review_and_acceptance_protected_roots(self):
        for lock in LOCKS:
            for mode in ('review', 'acceptance'):
                with self.subTest(lock=lock, mode=mode):
                    fixture = self.fixture(lock, protection=mode)
                    with patch.dict(os.environ, fixture.env, clear=True):
                        config = runtime.resolved_config(fixture.root)
                        with runtime.readonly_tempdir(runtime.readonly_protected_roots(fixture.root, config)) as path:
                            self.assertEqual(fixture.safe, path.parent)
                        self.assertFalse(path.exists())
                    for argv in [('doctor',), ('root', 'show', '--json')]:
                        before = fixture.snapshot(), manifest(fixture.protected)
                        self.successful_json(fixture.run(*argv))
                        self.assertEqual(before, (fixture.snapshot(), manifest(fixture.protected)))
                        self.assertEqual([], list(fixture.safe.iterdir()))
                    self.check_probe(fixture, fixture.safe)

    def test_missing_fifo_symlink_linked_parent_and_hardlinked_lock(self):
        for lock in LOCKS:
            for kind in ('missing', 'fifo', 'symlink', 'parent', 'hardlink'):
                with self.subTest(lock=lock, kind=kind):
                    fixture = self.fixture(lock)
                    fixture.lock.unlink()
                    other = fixture.base / 'outside.lock'
                    other.touch()
                    if kind == 'fifo':
                        os.mkfifo(fixture.lock)
                    elif kind == 'symlink':
                        fixture.lock.symlink_to(other)
                    elif kind == 'parent':
                        outer = fixture.base / 'outside-dir'
                        fixture.lock.parent.rename(outer)
                        (outer / 'tool.lock').touch()
                        fixture.lock.parent.symlink_to(outer, target_is_directory=True)
                    elif kind == 'hardlink':
                        os.link(other, fixture.lock)
                    before = fixture.snapshot()
                    result = fixture.run('root', 'show', '--json')
                    self.assertEqual(1, result.returncode, result.stderr)
                    self.assertIn({'missing': 'tool.lock missing', 'fifo': 'regular', 'symlink': 'linked paths',
                                   'parent': 'linked paths', 'hardlink': 'unlinked'}[kind], result.stderr)
                    self.assertEqual(before, fixture.snapshot())

    def test_deploy_lock_and_pending_marker(self):
        for lock in LOCKS:
            fixture = self.fixture(lock)
            child = ('import sys; from pathlib import Path; import windows_runtime as r\n'
                     'with r.command_lock(Path(sys.argv[1])):\n    print("locked", flush=True)\n    sys.stdin.read()')
            env = {**fixture.env, 'PYTHONPATH': str(fixture.root / '.studio')}
            with subprocess.Popen([sys.executable, '-B', '-c', child, str(fixture.root)], env=env,
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as process:
                try:
                    self.assertEqual('locked\n', process.stdout.readline())
                    before = fixture.snapshot()
                    for argv in [('root', 'show', '--json'), ('root', 'show'), ('component', 'interface', REF, '--json')]:
                        result = fixture.run(*argv)
                        self.assertEqual(1, result.returncode, result.stderr)
                        self.assertIn('Object is busy', result.stderr)
                    self.assertEqual(before, fixture.snapshot())
                finally:
                    process.communicate(timeout=10)
            write_json(fixture.lock.parent / 'deploy-pending.json', {})
            before = fixture.snapshot()
            result = fixture.run('root', 'show', '--json')
            self.assertEqual(1, result.returncode, result.stderr)
            self.assertIn('update is incomplete', result.stderr)
            self.assertEqual(before, fixture.snapshot())

    def test_workflow_advance_keeps_write_path(self):
        for lock in LOCKS:
            fixture = self.fixture(lock)
            digest = hashlib.sha256(fixture.script.read_bytes()).hexdigest()
            result = self.successful_json(fixture.run(*BOUND, 'workflow', 'advance', 'script', '--sha256', digest, '--json'))
            self.assertEqual('advanced', result['status'])
            self.assertTrue(fixture.cache.is_dir())
            self.assertTrue((fixture.store / '.runtime/operations.lock').is_file())
            self.assertTrue((fixture.work / '.runtime/operation.lock').is_file())
            self.assertIn(digest, (fixture.work / 'WORK.md').read_text())


    def script_digest(self, fixture):
        result = fixture.run(*BOUND, 'script', 'text')
        self.assertEqual(0, result.returncode, result.stderr)
        return hashlib.sha256(result.stdout.rstrip('\n').encode('utf-8')).hexdigest()

    def assert_tts_rejected(self, fixture, value, diagnostic):
        result = fixture.tts('--script-sha256', value)
        self.assertEqual(2, result.returncode, result.stderr)
        self.assertIn(diagnostic, result.stderr)
        self.assertEqual(0, fixture.calls())

    def assert_only_additions(self, before, after, additions, *, edited=()):
        self.assertEqual(set(additions), after.keys() - before.keys())
        self.assertEqual(set(), before.keys() - after.keys())
        parents = {Path(path).parent.as_posix() for path in additions}
        for path, (kind, size, _, _, _) in after.items():
            if path in additions:
                self.assertEqual(additions[path], kind, path)
                if kind == stat.S_IFREG:
                    self.assertEqual(0, size, path)
            elif path in parents:
                self.assertEqual(stat.S_IFDIR, kind, path)
                self.assertEqual((before[path][0], *before[path][3:]), (kind, *after[path][3:]), path)
            elif path not in edited:
                self.assertEqual(before[path], after[path], path)

    def test_tts_matching_digest_generates_candidate(self):
        for lock in LOCKS:
            fixture = self.fixture(lock, hot=True)
            digest = self.script_digest(fixture)
            result = self.successful_json(fixture.tts('--script-sha256', digest))
            self.assertEqual(1, fixture.calls())
            self.assertEqual('generated', result['status'])
            candidate = Path(result['path'])
            self.assertTrue((candidate / 'audio.wav').is_file())
            self.assertEqual(digest, runtime.read_json(candidate / 'manifest.json')['request']['script_sha256'])

    def test_tts_stale_digest_on_hot_roots(self):
        for lock in LOCKS:
            fixture = self.fixture(lock, hot=True, cache=True)
            digest = self.script_digest(fixture)
            write(fixture.script, fixture.script.read_text().replace(NARRATION, '一段测试旁白。'))
            before = fixture.snapshot()
            self.assert_tts_rejected(fixture, digest, 'Script SHA-256 mismatch')
            self.assertEqual(before, fixture.snapshot())

    def test_tts_invalid_digest_on_hot_roots(self):
        for lock in LOCKS:
            for invalid in ('a' * 63, 'A' * 64, 'g' * 64):
                with self.subTest(lock=lock, invalid=invalid):
                    fixture = self.fixture(lock, hot=True, cache=True)
                    before = fixture.snapshot()
                    self.assert_tts_rejected(fixture, invalid, '64 lowercase hexadecimal characters')
                    self.assertEqual(before, fixture.snapshot())

    def test_tts_stale_and_invalid_digest_on_cold_roots(self):
        for lock in LOCKS:
            for invalid in (None, 'a' * 63, 'A' * 64, 'g' * 64):
                with self.subTest(lock=lock, invalid=invalid):
                    fixture = self.fixture(lock)
                    if invalid is None:
                        digest = self.script_digest(fixture)
                        write(fixture.script, fixture.script.read_text().replace(NARRATION, '一段测试旁白。'))
                        diagnostic = 'Script SHA-256 mismatch'
                    else:
                        digest, diagnostic = invalid, '64 lowercase hexadecimal characters'
                    before = fixture.snapshot()
                    self.assert_tts_rejected(fixture, digest, diagnostic)
                    after = fixture.snapshot()
                    self.assertEqual(before[1:], after[1:])
                    self.assert_only_additions(before[0], after[0], {'.studio/.runtime/cache': stat.S_IFDIR})
                    self.assertEqual([], list(fixture.cache.iterdir()))

    def test_tts_changed_after_preflight_creates_only_operation_locks(self):
        for lock in LOCKS:
            fixture = self.fixture(lock, cache=True)
            digest = self.script_digest(fixture)
            previous = fixture.script.read_bytes()
            edited = previous.replace(NARRATION.encode(), '一段测试旁白。'.encode())
            fixture.install_hook('work', f"""
_fixture_preflight = preflight_tts_script
def preflight_tts_script(root, args):
    _fixture_preflight(root, args)
    Path({str(fixture.script)!r}).write_bytes({edited!r})
""")
            before = fixture.snapshot()
            self.assert_tts_rejected(fixture, digest, 'Script SHA-256 mismatch')
            after = fixture.snapshot()
            self.assertEqual(edited, fixture.script.read_bytes())
            self.assertEqual((before[0], *before[2:]), (after[0], *after[2:]))
            additions = {path: stat.S_IFREG for path in fixture.work_lock_paths()}
            additions.update({Path(path).parent.as_posix(): stat.S_IFDIR for path in additions.copy()})
            script_path = fixture.script.relative_to(fixture.store).as_posix()
            self.assertEqual(before[1][script_path][0], after[1][script_path][0])
            self.assertEqual(before[1][script_path][3:], after[1][script_path][3:])
            self.assert_only_additions(before[1], after[1], additions, edited={script_path})

    def test_tts_omitted_digest_keeps_baseline_and_public_text_hash(self):
        for lock in LOCKS:
            fixture = self.fixture(lock, hot=True)
            digest = self.script_digest(fixture)
            result = self.successful_json(fixture.tts())
            self.assertEqual(1, fixture.calls())
            candidate = runtime.read_json(Path(result['path']) / 'manifest.json')
            self.assertEqual(digest, candidate['request']['script_sha256'])
            self.assertEqual(NARRATION, candidate['request']['segments'][0]['text'])
            self.assertEqual(result['id'], self.successful_json(fixture.tts())['id'])
            self.assertEqual(1, fixture.calls())
