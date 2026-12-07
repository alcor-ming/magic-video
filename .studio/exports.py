"""Copy successful delivery files onto the export shelf, laid out the way uploads happen.

``<export_root>/<account>/<series>/<series>_E012_<account>_v01.mp4`` with the cover under the same name. A version
is one upload package: when the video or the cover changes, every file of the episode moves to the next version
together. Delivered names never change and nothing is overwritten or deleted; the previous version moves, under
its own name, into ``_superseded/`` beside the current one. ``publish-log.csv`` lists one row per episode for
finding and tracking uploads; the tool keeps its descriptive columns current and never touches the user's status,
date, link, notes or any column the user adds. ``.exports.json`` is the machine index with every copy's hash.
"""
from pathlib import Path
import csv
import hashlib
import io
import json
import os
import re
import shutil
import stat
import tempfile

from component_harness import package_write_lock
import storage
from storage import scoped_path
from windows_runtime import validate_review_path


NO_ACCOUNT = '_no-account'
NO_SERIES = '_no-series'
SUPERSEDED = '_superseded'
INDEX = '.exports.json'
LOG = 'publish-log.csv'
TOOL_COLUMNS = ('编号', '账号', '系列', '期数', '版本', '视频', '封面', 'Work', 'Variant')
USER_COLUMNS = ('状态', '发布日期', '链接', '备注')
PENDING, REPUBLISH, PUBLISHED = '待发', '待重发', '已发'


def sha256(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def component(value):
    if (not isinstance(value, str) or value in {'', '.', '..'}
            or re.search(r'[\x00-\x1f/\\:<>"|?*]', value) or value.endswith((' ', '.'))
            or re.fullmatch(r'(?i)(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?', value)):
        raise ValueError('Invalid export directory component')
    return value


def shelf_target(work_name, variant_name, *, series=None, number=None, account=None, label=None):
    """(account folder, series folder, file stem); the stem names the episode when the Work has a series number.

    ``label`` is the account id, plus the Variant when one Work has two Variants of that account.
    """
    work_name, variant_name = component(work_name), component(variant_name)
    account_folder = component(account) if account is not None else NO_ACCOUNT
    series_folder = component(series) if series is not None else NO_SERIES
    if series is None or number is None:
        return account_folder, series_folder, f'{work_name}_{variant_name}'
    if type(number) is not int or number < 1:
        raise ValueError('Series exports need a positive series number')
    return account_folder, series_folder, f'{series}_E{number:03d}_{component(label or account or variant_name)}'


def _empty_index():
    return {'schema_version': 3, 'episodes': {}}


def _read_index(path):
    try:
        content, _ = storage.read_verified_file(path.parent, path.name)
    except FileNotFoundError:
        return _empty_index()
    data = json.loads(content)
    if not isinstance(data, dict) or data.get('schema_version') != 3 or not isinstance(data.get('episodes'), dict):
        raise ValueError('Invalid export index')
    return data


def _write_atomic(folder, path, text, encoding='utf-8'):
    # An interrupted write must not reserve a shared temporary name forever.
    stream = tempfile.NamedTemporaryFile(mode='w', encoding=encoding, dir=folder, newline='',
                                         prefix='.exports-', suffix='.pending', delete=False)
    temporary = Path(stream.name)
    try:
        with stream:
            stream.write(text)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def _copy_verified(source, target, digest, *, payload=None):
    """Copy through ``.partial`` and link into place; an existing target must already hold these bytes."""
    temporary = scoped_path(target.parent, target.name + '.partial')
    for path in (target, temporary):
        if path.exists() and not stat.S_ISREG(os.lstat(path).st_mode):
            raise ValueError('Irregular export destination; refusing to overwrite')
    if target.exists():
        if (temporary.exists() and target.stat().st_nlink == 2
                and os.path.samefile(temporary, target) and sha256(target) == digest):
            temporary.unlink()
        if target.stat().st_nlink != 1 or sha256(target) != digest:
            raise ValueError('Existing export differs; refusing to overwrite')
        return
    if temporary.exists():
        if temporary.stat().st_nlink != 1 or sha256(temporary) != digest:
            raise ValueError('Incomplete export copy requires inspection')
    else:
        try:
            with temporary.open('xb') as outgoing:
                if payload is None:
                    with source.open('rb') as incoming:
                        shutil.copyfileobj(incoming, outgoing)
                else:
                    outgoing.write(payload)
                outgoing.flush()
                os.fsync(outgoing.fileno())
        except Exception:
            temporary.unlink(missing_ok=True)
            raise
    if sha256(temporary) != digest:
        temporary.unlink()
        raise ValueError('Source changed while copying export')
    # Lock excludes another publisher; exclusive linking also protects existing user files.
    try:
        os.link(temporary, target)
    except FileExistsError:
        raise ValueError('Export destination appeared; refusing to overwrite') from None
    temporary.unlink()


def _retire(root, item):
    """Move a superseded copy, under its own name, into ``_superseded/`` beside it."""
    current = scoped_path(root, item['file'])
    kept = scoped_path(root, str(Path(item['file']).parent / SUPERSEDED / Path(item['file']).name))
    if kept.exists():
        if kept.stat().st_nlink != 1 or sha256(kept) != item['sha256']:
            raise ValueError('Superseded export differs; refusing to overwrite')
        if current.exists():
            raise ValueError('Superseded export exists twice; inspect: ' + item['file'])
    elif current.exists():
        if current.stat().st_nlink != 1 or sha256(current) != item['sha256']:
            raise ValueError('Existing export differs; refusing to overwrite')
        kept.parent.mkdir(exist_ok=True)
        os.rename(current, kept)
    else:
        raise ValueError('Current export is missing; restore it before exporting again: ' + item['file'])
    item.update(file=kept.relative_to(root).as_posix(), current=False)


def _sync_log(root, data):
    """Rewrite the tool columns of ``publish-log.csv`` from the index, keeping every user-owned cell."""
    path = scoped_path(root, LOG)
    rows, extra = {}, []
    if path.exists():
        if path.stat().st_nlink != 1:
            raise ValueError('Linked publish log')
        reader = csv.DictReader(io.StringIO(path.read_text(encoding='utf-8-sig')))
        extra = [name for name in reader.fieldnames or () if name and name not in TOOL_COLUMNS + USER_COLUMNS]
        rows = {row['编号']: row for row in reader if row.get('编号')}
    output = []
    for key, episode in data['episodes'].items():
        current = {item['role']: item['file'] if item.get('indexed') else Path(item['file']).name
                   for item in episode['files'] if item['current']}
        row = rows.pop(episode['stem'], {})
        status = row.get('状态') or PENDING
        if row.get('版本') not in (None, '', str(episode['version'])) and status == PUBLISHED:
            status = REPUBLISH
        row.update({'编号': episode['stem'], '账号': episode['account_name'], '系列': episode['series_name'],
                    '期数': episode['number'] or '', '版本': episode['version'], '视频': current.get('video', ''),
                    '封面': current.get('cover', ''), 'Work': episode['work'], 'Variant': episode['variant'],
                    '状态': status})
        output.append(row)
    output.extend(rows.values())  # rows the tool does not know stay as the user left them
    output.sort(key=lambda row: (row.get('账号') or '', row.get('系列') or '',
                                 int(row['期数']) if str(row.get('期数') or '').isdigit() else 0, row.get('编号') or ''))
    text = io.StringIO()
    writer = csv.DictWriter(text, fieldnames=[*TOOL_COLUMNS, *USER_COLUMNS, *extra], extrasaction='ignore')
    writer.writeheader()
    writer.writerows(output)
    _write_atomic(root, path, text.getvalue(), encoding='utf-8-sig')


class ExportConflictError(ValueError):
    pass


def episode_snapshot(episode):
    if episode is None:
        return None
    rows = [item for item in episode['files'] if item['current']]
    current = {item['role']: item for item in rows}
    if len(rows) != len(current):
        raise ValueError('Duplicate current export role')
    return {'version': episode['version'], 'current': current}


def _post_export(root, target, sources, hashes, record, mode, expected):
    prefix = '/'.join(target[:2])
    stem = target[2]
    current = expected['current'] if expected else {}
    version = expected['version'] if expected else 0
    sha_changed = any(current.get(role, {}).get('sha256') != digest for role, digest in hashes.items())
    converting = any(not item.get('indexed') for item in current.values())
    if mode == 'index':
        changed = sha_changed or (not converting and current.keys() != hashes.keys())
        version += int(changed)
        paths = {role: Path(os.path.relpath(path, root.parent)).as_posix() for role, path in sources.items()}
        digests = hashes
    else:
        changed = sha_changed
        version += int(changed)
        digests = {**{role: item['sha256'] for role, item in current.items()}, **hashes}
        paths = {role: (f'{prefix}/{stem}_v{version:02d}'
                        + (sources[role] if role in sources else Path(current[role]['file'])).suffix.lower())
                 if changed else current[role]['file'] for role in digests}
    post = {role: {'role': role, 'current': True, 'file': paths[role], 'sha256': digests[role], 'version': version,
                   **{name: record[name] for name in ('work', 'variant', 'revision')},
                   **({'indexed': True} if mode == 'index' else {}),
                   **({'migrated': True} if record.get('migrated') else {})} for role in sorted(digests)}
    return post, version, changed, converting


def _retired_path(file):
    path = Path(file)
    return (path.parent / SUPERSEDED / path.name).as_posix()


def _shelf_digest(root, relative):
    return storage.read_verified_file(root, relative)[1]


def _already_placed(root, mode, episode, post, version, record, current, changed, retain_copies):
    if (episode is None or episode['version'] != version
            or any(episode.get(key) != record[key] for key in ('work', 'variant'))):
        return False
    actual = episode_snapshot(episode)['current']
    if actual.keys() != post.keys():
        return False
    for role, row in post.items():
        if (any(actual[role].get(key) != row[key] for key in ('file', 'sha256', 'version', 'work', 'variant', 'revision'))
                or bool(actual[role].get('indexed')) != (mode == 'index')):
            return False
    history = [row for row in episode['files'] if not row['current']]
    if mode == 'index':
        return not retain_copies or all({**row, 'current': False} in history
                                        for row in current.values() if not row.get('indexed'))
    try:
        if any(_shelf_digest(root, row['file']) != row['sha256'] for row in post.values()):
            return False
        for row in current.values() if changed else ():
            kept = _retired_path(row['file'])
            if (os.path.lexists(scoped_path(root, row['file'])) or _shelf_digest(root, kept) != row['sha256']
                    or {**row, 'file': kept, 'current': False} not in history):
                return False
    except (OSError, ValueError):
        return False
    return True


def _place_locked(root, target, sources, record, mode, hashes, *, payloads=None, reconcile=False,
                  expected_episode=None, retain_copies=False):
    key = '/'.join(target)
    index_path = scoped_path(root, INDEX)
    data = _read_index(index_path)
    episode = data['episodes'].get(key)
    observed = episode_snapshot(episode)
    base = expected_episode if reconcile else observed
    current = base['current'] if base else {}
    post, version, changed, converting = _post_export(root, target, sources, hashes, record, mode, base)
    folder = next(iter(sources.values())).parent if mode == 'index' else scoped_path(root, '/'.join(target[:2]))
    success = reconcile and _already_placed(root, mode, episode, post, version, record, current, changed, retain_copies)
    if reconcile and not success and observed != expected_episode:
        raise ExportConflictError('Export episode changed while publication was pending: ' + key)
    if not success:
        if mode == 'copy':
            _place_copies(root, folder, sources, hashes, post, current, changed, payloads)
        write = observed != {'version': version, 'current': post} or (retain_copies and converting)
        if write:
            history = [item for item in (episode or {}).get('files', []) if not item['current']]
            if mode == 'index' and (changed or converting and retain_copies):
                history.extend({**item, 'current': False} for item in current.values())
            elif mode == 'copy' and changed:
                history.extend({**item, 'file': _retired_path(item['file']), 'current': False}
                               for item in current.values())
            episode = {'stem': target[2], 'version': version, 'files': [*history, *post.values()],
                       **{name: record[name] for name in ('work', 'variant', 'account_name', 'series_name', 'number')}}
            data['episodes'][key] = episode
            _write_atomic(root, index_path, json.dumps(data, ensure_ascii=False, indent=2))
    receipt = {'directory': str(folder), 'name': target[2], 'version': version,
               'files': {role: Path(item['file']).name for role, item in post.items()}, 'log': str(scoped_path(root, LOG)),
               **{name: record[name] for name in ('work', 'variant', 'revision')}}
    try:
        _sync_log(root, data)
    except OSError as error:
        receipt['log_error'] = f'{LOG} not updated ({error}); close it in other programs and export again'
    return receipt


def _place_copies(root, folder, sources, hashes, post, current, changed, payloads):
    if not changed:
        for role, source in sources.items():
            _copy_verified(source, scoped_path(root, current[role]['file']), hashes[role],
                           payload=None if payloads is None else payloads[role])
        return
    package, contents = dict(sources), dict(payloads or {})
    for role in current.keys() - sources.keys():
        row = current[role]
        relative = row['file']
        if not os.path.lexists(scoped_path(root, relative)):
            relative = _retired_path(relative)
        data, digest = storage.read_verified_file(root, relative)
        if digest != row['sha256']:
            raise ValueError('Existing export differs; refusing to overwrite')
        package[role] = scoped_path(root, relative)
        contents[role] = data
    folder.mkdir(parents=True, exist_ok=True)
    for role, item in post.items():
        _copy_verified(package[role], scoped_path(root, item['file']), item['sha256'], payload=contents.get(role))
    for role in sorted(current):
        _retire(root, dict(current[role]))


def place(export_root, target, sources, record, mode='copy'):
    """Publish an episode or migrate a legacy shelf copy."""
    root = Path(export_root).absolute()
    validate_review_path(root)
    target = tuple(component(part) for part in target)
    with package_write_lock(scoped_path(root, '.export.lock')):
        hashes = {role: sha256(path) for role, path in sources.items()}
        return _place_locked(root, target, sources, record, mode, hashes)


def validate_publish_eligibility(export_root, work, variant, sources, *, target, revision, review, mode):
    if mode not in ('copy', 'index'):
        raise ValueError('export_mode must be copy or index')
    if review:
        raise ValueError('Review/test-work cannot publish exports')
    if type(revision) is not int or revision < 1 or not isinstance(sources, dict) or not sources:
        raise ValueError('Export requires a positive revision and delivery files')
    if set(sources) - {'video', 'cover'}:
        raise ValueError('Unknown export media role')
    root, work, variant = (Path(path).absolute() for path in (export_root, work, variant))
    for path in (root, work, variant):
        validate_review_path(path)
    variant_input = variant
    work, variant = work.resolve(), variant.resolve()
    if not variant.is_relative_to(work):
        raise ValueError('Variant must belong to Work')
    if not isinstance(target, (tuple, list)) or len(target) != 3:
        raise ValueError('Invalid export target')
    target = tuple(component(part) for part in target)
    shelf = scoped_path(root, '/'.join(target[:2]))
    if shelf.is_relative_to(variant) or variant.is_relative_to(shelf) or root.resolve().is_relative_to(variant):
        raise ValueError('Export shelf must be separate from Variant source')
    checked = {}
    for role, source in sources.items():
        source = Path(source).absolute()
        origin = variant_input if source.is_relative_to(variant_input) else variant
        if not source.is_relative_to(origin):
            raise ValueError('Export source must belong to Variant')
        relative = source.relative_to(origin).as_posix()
        checked[role] = scoped_path(variant, relative)
        if source.suffix.lower() not in ({'.mp4'} if role == 'video' else storage.COVER_SUFFIXES):
            raise ValueError('Unexpected export media extension')
    return root, variant, target, checked


def reconcile_pending_place(export_root, work, variant, target, sources, record, *, mode, retain_copies,
                            expected_episode, expected_hashes: dict[str, str] | None = None,
                            verify_files: dict[str, tuple[Path, str]] | None = None, review=False):
    variant_input = Path(variant).absolute()
    root, variant, target, sources = validate_publish_eligibility(
        export_root, work, variant_input, sources, target=target, revision=record.get('revision'), review=review, mode=mode)
    if (record.get('work') != Path(work).name or record.get('variant') != variant.name
            or not {'account_name', 'series_name', 'number'} <= record.keys()):
        raise ValueError('Pending export belongs to a different Work or Variant')
    if expected_hashes is not None and (set(expected_hashes) != sources.keys()
                                        or not all(map(storage.is_sha256, expected_hashes.values()))):
        raise ValueError('Invalid frozen export hashes')
    checked_files = {}
    for role, (path, digest) in (verify_files or {}).items():
        path = Path(path).absolute()
        origin = variant_input if path.is_relative_to(variant_input) else variant
        if not path.is_relative_to(origin):
            # A direct caller may supply a path with an alias above the verified Variant.
            origin = next((parent for parent in reversed(path.parents) if parent.resolve() == variant), None)
        if origin is None or not storage.is_sha256(digest):
            raise ValueError('Invalid additional frozen export file')
        checked_files[role] = scoped_path(variant, path.relative_to(origin).as_posix()), digest
    with package_write_lock(scoped_path(root, '.export.lock')):
        hashes, payloads, measured = {}, {}, {}
        for role, path in sources.items():
            content, digest = storage.read_verified_file(variant, path.relative_to(variant).as_posix())
            if expected_hashes is not None and expected_hashes[role] != digest:
                raise ValueError('Frozen export source changed: ' + role)
            hashes[role] = digest
            measured[path] = digest
            if mode == 'copy':
                payloads[role] = content
        for role, (path, expected) in checked_files.items():
            digest = measured.get(path)
            if digest is None:
                digest = storage.read_verified_file(variant, path.relative_to(variant).as_posix())[1]
            if digest != expected:
                raise ValueError('Frozen export source changed: ' + role)
        return _place_locked(root, target, sources, record, mode, hashes, payloads=payloads, reconcile=True,
                             expected_episode=expected_episode, retain_copies=retain_copies)


def publish(export_root, work, variant, files, *, series=None, number=None, account=None, label=None,
            series_name=None, account_name=None, revision=1, review=False, mode='copy'):
    target = shelf_target(Path(work).name, Path(variant).name, series=series, number=number, account=account, label=label)
    root, variant, target, sources = validate_publish_eligibility(
        export_root, work, variant, files, target=target, revision=revision, review=review, mode=mode)
    for path in sources.values():
        storage.read_verified_file(variant, path.relative_to(variant).as_posix())
    return place(root, target, sources, {'work': Path(work).name, 'variant': variant.name, 'revision': revision,
                                         'account_name': account_name or account or '',
                                         'series_name': series_name or series or '', 'number': number}, mode=mode)


def reindex_copies(export_root, data, legacy, works, statuses, *, delete=False):
    """Inventory shelf copies against retained Work media, deleting only verified duplicates."""
    from datetime import datetime

    root = Path(export_root).absolute()
    hashes, broken_variants = {}, set()
    for work_id, work in works.items():
        hashes[work_id] = {'video': set(), 'cover': set()}
        for variant in sorted(work.glob('variants/*')):
            if not variant.is_dir():
                continue
            try:
                storage.scoped_path(work, f'variants/{variant.name}/final')
                if os.path.lexists(scoped_path(variant, '.runtime/final-promotion/prepared.json')):
                    raise ValueError('Final promotion recovery pending')
                package_path = 'final/package.json'
                try:
                    data_bytes, package_sha = storage.read_verified_file(variant, package_path)
                except FileNotFoundError:
                    package = None
                    package_sha = None
                else:
                    package = storage.validate_package_schema(json.loads(data_bytes))
                for relative in ('.runtime/finalize.json', '.runtime/final-package.json'):
                    try:
                        receipt = json.loads(storage.read_verified_file(variant, relative)[0])
                    except FileNotFoundError:
                        continue
                    if ('package_sha256' in receipt or relative.endswith('final-package.json')) and (
                            not storage.is_sha256(receipt.get('package_sha256'))
                            or receipt['package_sha256'] != package_sha or receipt.get('package') != package):
                        raise ValueError('Final package receipt changed')
                video_hashes = set()
                paths = [variant / 'final/final.mp4', *(variant / 'final/history').glob('*/final.mp4')]
                for path in paths:
                    try:
                        _, digest = storage.read_verified_file(variant, path.relative_to(variant).as_posix())
                    except FileNotFoundError:
                        continue
                    video_hashes.add(digest)
                cover_hashes = set()
                for row in (package or {}).get('covers', []):
                    digest = _shelf_digest(variant, 'final/' + row['file'])
                    if digest != row['sha256']:
                        raise ValueError('Final package cover changed')
                    cover_hashes.add(digest)
                hashes[work_id]['video'].update(video_hashes)
                hashes[work_id]['cover'].update(cover_hashes)
            except (ValueError, OSError, AttributeError, TypeError):
                broken_variants.add((work_id, variant.name))
    candidates = {}
    for key, episode in data['episodes'].items():
        for item in episode['files']:
            if not item.get('indexed'):
                path = scoped_path(root, item['file'])
                if path.is_file():
                    candidate = candidates.setdefault(path, {'owners': set(), 'bindings': set(), 'items': [], 'legacy': False})
                    candidate['owners'].add(key)
                    candidate['bindings'].add((episode['work'], episode['variant'], item['role'], item['sha256']))
                    candidate['items'].append(item)
    for entry in legacy:
        owners = {key for key, episode in data['episodes'].items()
                  if (episode['work'], episode['variant']) == (entry['work'], entry['variant'])}
        for role, source in entry['files'].items():
            path = scoped_path(root, source.relative_to(root).as_posix())
            if path.is_file():
                candidate = candidates.setdefault(path, {'owners': set(), 'bindings': set(), 'items': [], 'legacy': False})
                candidate['owners'].update(owners)
                candidate['bindings'].add((entry['work'], entry['variant'], role, entry['hashes'][role]))
                candidate['legacy'] = True
                # Legacy media also gets a historical entry in the central index
                # when deleted, leaving the old layout's index intact.
                for key in owners:
                    if not any(item['file'] == path.relative_to(root).as_posix()
                               for item in data['episodes'][key]['files'] if not item.get('indexed')):
                        candidate['items'].append((key, {'role': role, 'file': path.relative_to(root).as_posix(),
                            'sha256': entry['hashes'][role], 'current': False,
                            'version': data['episodes'][key]['version'], 'work': entry['work'],
                            'variant': entry['variant'], 'revision': entry['revision']}))
    copies, empty_dirs = [], set()
    for path, candidate in sorted(candidates.items()):
        relative = path.relative_to(root).as_posix()
        try:
            content, digest = storage.read_verified_file(root, relative)
        except (OSError, ValueError):
            continue
        deletable = (all((work_id, variant) not in broken_variants and declared == digest
                         and digest in hashes.get(work_id, {}).get(role, ())
                         for work_id, variant, role, declared in candidate['bindings'])
                     and all(statuses.get(key) in ('already_indexed', 'converted') for key in candidate['owners']))
        item = {'path': relative, 'bytes': len(content), 'sha256': digest,
                'class': 'deletable' if deletable else 'unique', 'deleted': False}
        if delete and deletable and candidate['owners']:
            checked = scoped_path(root, relative)
            try:
                unchanged = _shelf_digest(root, relative) == digest
            except (OSError, ValueError):
                unchanged = False
            if unchanged:
                checked.unlink()
                item['deleted'] = True
                stamp = datetime.now().astimezone().isoformat(timespec='seconds')
                for record in candidate['items']:
                    if isinstance(record, tuple):
                        key, record = record
                        data['episodes'][key]['files'].append(record)
                    record['deleted_at'] = stamp
                if candidate['legacy']:
                    empty_dirs.update(parent for parent in path.parents if parent != root and parent.is_relative_to(root))
                elif path.parent.name == SUPERSEDED:
                    empty_dirs.add(path.parent)
        copies.append(item)
    for folder in sorted(empty_dirs, key=lambda path: len(path.parts), reverse=True):
        folder = scoped_path(root, folder.relative_to(root).as_posix())
        if folder.is_dir() and not any(folder.iterdir()):
            folder.rmdir()
    return copies


def legacy_entries(export_root):
    """Exports written by the old ``<series>/<Work>/<Variant>/`` shelf, oldest first, for migration."""
    root = Path(export_root).absolute()
    found = []
    for index in sorted(root.glob(f'*/*/*/{INDEX}')):
        variant_dir = index.parent
        work_dir, series_dir = variant_dir.parent, variant_dir.parent.parent
        if index.is_symlink() or index.stat().st_nlink != 1:
            raise ValueError('Linked export index: ' + str(index))
        entries = json.loads(index.read_text(encoding='utf-8'))
        if not isinstance(entries, list):
            raise ValueError('Invalid legacy export index: ' + str(index))
        for entry in sorted(entries, key=lambda item: item['sequence']):
            found.append({'series': None if series_dir.name == '未分系列' else series_dir.name, 'work': work_dir.name,
                          'variant': variant_dir.name, 'revision': entry['revision'], 'sequence': entry['sequence'],
                          'files': {role: variant_dir / name for role, name in entry['files'].items()},
                          'hashes': entry['hashes']})
    return found
