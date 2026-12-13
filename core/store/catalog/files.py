import hashlib
import os
import re
import stat
import unicodedata
from contextlib import contextmanager
from types import MappingProxyType

from contracts.generation.canonical import ContractError, require


DEVICE = re.compile(r"con|prn|aux|nul|com[1-9]|lpt[1-9]")


def register_path(path, names, *, directory=False):
    require(isinstance(path, str) and 0 < len(path) <= 1024, "unsafe-path")
    parts = path.split("/")
    require(len(parts) <= 48, "path-depth")
    prefix = ""
    for index, part in enumerate(parts):
        folded = unicodedata.normalize("NFKC", part).casefold()
        require(folded and not folded.startswith(".") and not folded.endswith((" ", "."))
                and not DEVICE.fullmatch(folded.split(".")[0].rstrip()) and not re.search(r'[\x00-\x1f\\/:*?"<>|!]', folded),
                "unsafe-path")
        prefix += "/" + folded
        is_directory = directory or index < len(parts) - 1
        if prefix in names:
            require(is_directory and names[prefix] == (part, True), "path-collision")
        names[prefix] = part, is_directory


def regular(info, directory):
    require(not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT, "reparse-point")
    if directory:
        require(stat.S_ISDIR(info.st_mode), "unsafe-directory")
    else:
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, "unsafe-file")


@contextmanager
def checked_open(path, parent, before, directory):
    regular(before, directory)
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    flags |= getattr(os, "O_DIRECTORY", 0) if directory else getattr(os, "O_BINARY", 0)
    descriptor = os.open(path, flags, dir_fd=parent)
    try:
        actual = os.fstat(descriptor)
        regular(actual, directory)
        require(os.path.samestat(before, actual) and before.st_size == actual.st_size, "changed-file")
        yield descriptor
    finally:
        os.close(descriptor)


def snapshot(root, manifest, identities, max_file=64 << 20, max_total=256 << 20, max_entries=8192):
    names, result = {}, {}
    allowed_dirs = set()
    remaining = max_total
    for path in manifest:
        register_path(path, names)
        allowed_dirs.update(path[:index] for index, char in enumerate(path) if char == "/")
    names.clear()

    def visit(parent, prefix):
        nonlocal remaining
        with os.scandir(parent) as entries:
            for entry in entries:
                path = prefix + entry.name
                info = entry.stat(follow_symlinks=False)
                directory = stat.S_ISDIR(info.st_mode)
                register_path(path, names, directory=directory)
                require(len(names) <= max_entries, "entry-budget")
                if directory:
                    require(path in allowed_dirs, "unlisted-directory", path)
                else:
                    require(path in manifest, "unlisted-file")
                identity = info.st_dev, info.st_ino
                require(identity not in identities, "file-alias")
                identities.add(identity)
                if os.name == "nt" and directory:
                    regular(info, True)
                    visit(entry.path, path + "/")
                    continue
                with checked_open(entry.path, parent if isinstance(parent, int) else None, info, directory) as descriptor:
                    if directory:
                        visit(descriptor, path + "/")
                        continue
                    size, digest = manifest[path]
                    require(type(size) is int and size == info.st_size, "size-mismatch")
                    require(size <= min(max_file, remaining), "byte-budget")
                    with os.fdopen(descriptor, "rb", closefd=False) as stream:
                        data = stream.read(size + 1)
                    regular(os.fstat(descriptor), False)
                    require(len(data) == size and hashlib.sha256(data).hexdigest() == digest, "digest-mismatch")
                    remaining -= size
                    result[path] = data

    try:
        info = os.lstat(root)
        identity = info.st_dev, info.st_ino
        require(identity not in identities, "root-alias")
        identities.add(identity)
        if os.name == "nt":
            regular(info, True)
            visit(root, "")
        else:
            with checked_open(root, None, info, True) as descriptor:
                visit(descriptor, "")
    except OSError:
        raise ContractError("unreadable-tree") from None
    require(result.keys() == manifest.keys(), "missing-file")
    return MappingProxyType(result)
