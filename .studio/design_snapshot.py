"""Copy card files into a Variant without replacing its authored project assets."""
from __future__ import annotations

from contextlib import contextmanager
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import tempfile
from types import MappingProxyType

import designs
from storage import scoped_path
from windows_runtime import validate_review_path


IGNORED_SNAPSHOT_DIRS = ('study',)


def receipt_digest(receipt: dict) -> str:
    canonical = {key: receipt[key] for key in ('design', 'files', 'references')}
    return hashlib.sha256(json.dumps(canonical, sort_keys=True, ensure_ascii=False,
                                     separators=(',', ':'), allow_nan=False).encode('utf-8')).hexdigest()


def _read_tree_payloads(root: Path, *, ignore_top=(), ignore_dots=False) -> dict[str, bytes]:
    root = root.absolute()
    payloads = {}
    directories = {}
    leaves = {}
    posix = os.name == 'posix'
    error_message = 'Card snapshot tree changed or contains links or non-regular entries'

    def file_identity(info):
        return info.st_dev, info.st_ino

    def check_type(info, predicate):
        if (not predicate(info.st_mode)
                or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
            raise ValueError(error_message)

    def file_stamp(info):
        check_type(info, stat.S_ISREG)
        if info.st_nlink != 1:
            raise ValueError(error_message)
        return (*file_identity(info), info.st_size, info.st_mtime_ns, info.st_ctime_ns)

    def entry_stat(path, parent_fd):
        return os.lstat(path.name, dir_fd=parent_fd) if parent_fd is not None else path.lstat()

    @contextmanager
    def open_directory(path, info, parent_fd=None):
        check_type(info, stat.S_ISDIR)
        if not posix:
            validate_review_path(path)
            if file_identity(path.lstat()) != file_identity(info):
                raise ValueError(error_message)
            yield None
            return
        fd = os.open(path.name if parent_fd is not None else path,
                     os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent_fd)
        try:
            if file_identity(os.fstat(fd)) != file_identity(info):
                raise ValueError(error_message)
            yield fd
        finally:
            os.close(fd)

    def visit(path, parts, info, fd, *, verify=False):
        names = sorted(os.listdir(fd if fd is not None else path))
        record = (file_identity(info), names)
        if verify:
            if directories[parts] != record:
                raise ValueError(error_message)
        else:
            directories[parts] = record
        for name in names:
            if (not parts and name in ignore_top) or (ignore_dots and (name.startswith('.') or name == '__pycache__')):
                continue
            child = path / name
            child_parts = (*parts, name)
            child_info = entry_stat(child, fd)
            if stat.S_ISDIR(child_info.st_mode):
                if verify and child_parts not in directories:
                    raise ValueError(error_message)
                with open_directory(child, child_info, fd) as child_fd:
                    visit(child, child_parts, child_info, child_fd, verify=verify)
                continue
            stamp = file_stamp(child_info)
            if verify:
                if leaves.get(child_parts) != stamp:
                    raise ValueError(error_message)
                continue
            flags = os.O_RDONLY | (os.O_NOFOLLOW | getattr(os, 'O_NONBLOCK', 0)
                                   if posix else os.O_BINARY)
            leaf_fd = os.open(name if fd is not None else child, flags, dir_fd=fd)
            try:
                if file_stamp(os.fstat(leaf_fd)) != stamp:
                    raise ValueError(error_message)
                with os.fdopen(leaf_fd, 'rb', closefd=False) as stream:
                    payloads['/'.join(child_parts)] = stream.read()
                if file_stamp(os.fstat(leaf_fd)) != stamp:
                    raise ValueError(error_message)
            finally:
                os.close(leaf_fd)
            leaves[child_parts] = stamp

    try:
        validate_review_path(root)
        info = root.lstat()
        with open_directory(root, info) as fd:
            visit(root, (), info, fd)
            validate_review_path(root)
            if file_identity(root.lstat()) != file_identity(info):
                raise ValueError(error_message)
            visit(root, (), info, fd, verify=True)
    except (OSError, ValueError) as error:
        raise ValueError(error_message) from error
    return payloads


def _card_from_payloads(payloads):
    try:
        card = json.loads(payloads['card/design.json'].decode('utf-8'))
    except (KeyError, ValueError) as error:
        raise ValueError('Missing or invalid card/design.json') from error
    if not isinstance(card, dict):
        raise ValueError('Invalid card/design.json')
    return card


def _receipt_from_payloads(card, payloads):
    files = {name: hashlib.sha256(data).hexdigest() for name, data in sorted(payloads.items())}
    references = {}
    for name, digest in files.items():
        if name.startswith('references/'):
            parts = name.split('/', 3)
            if len(parts) != 4:
                raise ValueError('Invalid frozen card reference path')
            _, owner, asset, relative = parts
            ref = f'{owner}/{asset}'
            designs._parse_reference(ref)
            references.setdefault(ref, {})[relative] = digest
    declared = card.get('references', [])
    if not isinstance(declared, list):
        raise ValueError('Invalid frozen card reference list')
    for ref in declared:
        designs._parse_reference(ref)
        if 'asset.json' not in references.get(ref, {}):
            raise ValueError('Missing referenced asset: ' + ref)
    if set(references) != set(declared):
        raise ValueError('Frozen card references changed')
    return {'design': card, 'files': files, 'references': references}


def stage(identity: str, *, root=None, config=None) -> dict:
    if identity in designs.RETIRED:
        designs.require(identity, root, config)
    directory = designs.card_path(identity) if root is None and config is None else designs.card_path(identity, root, config)
    payloads = {f'card/{name}': data for name, data in
                _read_tree_payloads(directory, ignore_top=IGNORED_SNAPSHOT_DIRS, ignore_dots=True).items()}
    card = designs._validate_card(identity, _card_from_payloads(payloads), strict=True)
    if card.get('type') == designs.MATERIAL:
        raise designs.DesignError(f'{identity!r} is a material card')
    for ref in card.get('references', []):
        owner, asset = designs._parse_reference(ref)
        designs.assert_reference_direction(identity, owner, root=root, config=config)
        owner_path = designs.card_path(owner) if root is None and config is None else designs.card_path(owner, root, config)
        validate_review_path(owner_path)
        origin = scoped_path(owner_path, 'assets/' + asset)
        if not origin.exists():
            raise ValueError('Missing referenced asset: ' + ref)
        payloads.update({f'references/{ref}/{name}': data for name, data in _read_tree_payloads(origin).items()})
    receipt = _receipt_from_payloads(card, payloads)
    return {'identity': identity, 'card': deepcopy(card), 'receipt': receipt,
            'digest': receipt_digest(receipt), 'payloads': MappingProxyType(payloads)}


class _InventoryBytes(bytes):
    """Keep inventory's text reader on the staged bytes."""

    def read_text(self, encoding='utf-8'):
        return self.decode(encoding)


def inventory(identity):
    staged = stage(identity)
    return staged['receipt'], MappingProxyType({name: _InventoryBytes(data) for name, data in staged['payloads'].items()})


def verify(directory: Path, receipt: dict) -> None:
    if not isinstance(receipt, dict) or not all(isinstance(receipt.get(key), dict)
                                                for key in ('design', 'files', 'references')):
        raise ValueError('Invalid frozen card receipt')
    payloads = _read_tree_payloads(directory)
    actual = _receipt_from_payloads(_card_from_payloads(payloads), payloads)
    if actual['files'] != receipt['files']:
        raise ValueError('Frozen card files changed')
    if actual['design'] != receipt['design']:
        raise ValueError('Frozen card design changed')
    if actual['references'] != receipt['references']:
        raise ValueError('Frozen card references changed')


def load_verified_by_digest(variant: Path, digest: str) -> dict:
    if not isinstance(digest, str) or not re.fullmatch(r'[0-9a-f]{64}', digest):
        raise ValueError('Invalid frozen card snapshot digest')
    relative = 'vendor/designs/' + digest
    directory = scoped_path(variant, relative)
    if not directory.is_dir():
        raise ValueError('Missing frozen card snapshot: ' + digest)
    payloads = _read_tree_payloads(directory)
    receipt = _receipt_from_payloads(_card_from_payloads(payloads), payloads)
    if receipt_digest(receipt) != digest:
        raise ValueError('Frozen card snapshot digest changed')
    verify(directory, receipt)
    return {**receipt, 'path': relative}


def freeze_staged(variant: Path, staged: dict) -> dict:
    receipt = staged['receipt']
    if receipt_digest(receipt) != staged['digest']:
        raise ValueError('Staged card receipt changed')
    relative = 'vendor/designs/' + staged['digest']
    destination = scoped_path(variant, relative)
    if not destination.exists():
        destination.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='.card-', dir=destination.parent) as temporary:
            staging = Path(temporary) / 'files'
            staging.mkdir()
            for name, data in staged['payloads'].items():
                target = scoped_path(staging, name)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
            verify(staging, receipt)
            try:
                staging.rename(destination)
            except OSError:
                if not destination.is_dir():
                    raise
    verify(destination, receipt)
    return {**receipt, 'path': relative}


def freeze(variant, identity):
    return freeze_staged(variant, stage(identity))


def diff_receipts(old_receipt: dict, new_receipt: dict) -> dict:
    before, after = old_receipt['files'], new_receipt['files']
    files = sorted(name for name in before.keys() | after.keys() if before.get(name) != after.get(name))
    before_refs, after_refs = old_receipt['references'], new_receipt['references']
    refs = sorted(ref for ref in before_refs.keys() | after_refs.keys() if before_refs.get(ref) != after_refs.get(ref))
    own = set()
    for receipt in (old_receipt, new_receipt):
        card = receipt['design']
        prefix = 'card/' + (card.get('assets') or {}).get('directory', 'assets').strip('/') + '/'
        own.update(card['id'] + '/' + name[len(prefix):].split('/')[0]
                   for name in files if name.startswith(prefix) and '/' in name[len(prefix):])
    return {'files': files, 'references': refs, 'reinstall_assets': sorted(own | set(refs)),
            'message': f'卡片自本 Draft 后有变化（{len(files)} 个文件、{len(refs)} 个引用资产）' if files else None}


def changes(receipt):
    return diff_receipts(receipt, stage(receipt['design']['id'])['receipt'])
