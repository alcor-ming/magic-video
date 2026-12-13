import errno
import os
import stat
import tempfile
import unicodedata
from contextlib import contextmanager
from pathlib import Path

from contracts.generation.canonical import ContractError, require
from core.store.catalog.files import checked_open, register_path, regular


def exact_name(path):
    with os.scandir(path.parent) as entries:
        require(any(entry.name == path.name for entry in entries), "path-collision")


def lineage(path):
    path = Path(path).absolute()
    require(".." not in path.parts, "unsafe-path")
    identities = []
    for part in (*reversed(path.parents), path):
        info = part.lstat()
        regular(info, True)
        identities.append((info.st_dev, info.st_ino))
    return path, identities


def directory(path, *, separate_from=None):
    path, chain = lineage(path)
    paths = [path]
    if separate_from is not None:
        other, ancestors = lineage(separate_from)
        require(chain[-1] not in ancestors and ancestors[-1] not in chain, "root-overlap")
        paths.append(other)
    for folder in paths:
        for part in (*reversed(folder.parents), folder):
            if part.name:
                exact_name(part)
    return path


def child(parent, name, *, create=False):
    register_path(name, {})
    require("/" not in name, "unsafe-path")
    regular(parent.lstat(), True)
    folded = unicodedata.normalize("NFKC", name).casefold()
    with os.scandir(parent) as entries:
        for entry in entries:
            if unicodedata.normalize("NFKC", entry.name).casefold() == folded:
                require(entry.name == name, "path-collision")
    path = parent / name
    if create:
        path.mkdir(mode=0o700, exist_ok=True)
        regular(path.lstat(), True)
    return path


def read(path, limit=256 << 20):
    path = Path(path)
    directory(path.parent)
    register_path(path.name, {})
    exact_name(path)
    before = path.lstat()
    require(before.st_size <= limit, "byte-budget")
    with checked_open(path, None, before, False) as fd:
        with os.fdopen(fd, "rb", closefd=False) as stream:
            data = stream.read(before.st_size + 1)
        after = os.fstat(fd)
        regular(after, False)
        require(len(data) == before.st_size and before.st_mtime_ns == after.st_mtime_ns, "changed-file")
    return data


def index_file(info):
    # A concurrent replace may unlink an already-open revision.
    require(not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            and stat.S_ISREG(info.st_mode) and info.st_nlink <= 1, "unsafe-file")
    require(info.st_size <= 64 << 20, "byte-budget")


def read_index(path):
    directory(path.parent)
    register_path(path.name, {})
    if not hasattr(os, "O_NOFOLLOW"):
        index_file(path.lstat())
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        fd = os.open(path, flags | getattr(os, "O_BINARY", 0))
    except OSError as error:
        if error.errno == errno.ELOOP:
            raise ContractError("unsafe-file") from None
        raise
    try:
        info = os.fstat(fd)
        index_file(info)
        with os.fdopen(fd, "rb", closefd=False) as stream:
            data = stream.read(info.st_size + 1)
        require(len(data) == info.st_size, "changed-file")
        return data
    finally:
        os.close(fd)


@contextmanager
def staged(path, data):
    fd, temp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        yield temp
    finally:
        Path(temp).unlink(missing_ok=True)


def publish(temp, path):
    if os.path.lexists(path):
        regular(path.lstat(), False)
    os.replace(temp, path)
    if os.name != "nt":
        fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def replace(path, data):
    with staged(path, data) as temp:
        publish(temp, path)
