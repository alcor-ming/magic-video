import ctypes
import errno
import hashlib
import os
import stat
import sys
import tempfile
import unicodedata
from contextlib import contextmanager
from pathlib import Path

from contracts.generation.canonical import ContractError, require
from core.store.catalog.files import checked_open, register_path, regular
from core.store.generations.native import seal

MEDIA_LIMIT = 2 << 30
CHUNK_SIZE = 1 << 20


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


@contextmanager
def file_reader(path, limit):
    path = Path(path)
    directory(path.parent)
    register_path(path.name, {})
    exact_name(path)
    before = path.lstat()
    regular(before, False)
    require(before.st_size <= limit, "byte-budget")
    with checked_open(path, None, before, False) as fd:
        with os.fdopen(fd, "rb", closefd=False) as stream:
            yield stream, before
        unchanged(before, os.fstat(fd))


def unchanged(before, after):
    regular(after, False)
    require(os.path.samestat(before, after) and before.st_size == after.st_size
            and before.st_mtime_ns == after.st_mtime_ns, "changed-file")


def read(path, limit=256 << 20):
    with file_reader(path, limit) as (stream, before):
        data = stream.read(before.st_size + 1)
        require(len(data) == before.st_size, "changed-file")
    return data


def chunks(stream, size):
    total = 0
    while block := stream.read(min(CHUNK_SIZE, size - total + 1)):
        total += len(block)
        require(total <= size, "changed-file")
        yield block
    require(total == size, "changed-file")


def stream_digest(path, limit=MEDIA_LIMIT, dest=None):
    digest = hashlib.sha256()
    with file_reader(path, limit) as (stream, before):
        for block in chunks(stream, before.st_size):
            digest.update(block)
            if dest is not None:
                dest.write(block)
    return digest.hexdigest(), before.st_size


def clone_file(src, dst):
    # A failed clonefile is atomic. The exclusive fallback owns any file it creates.
    clone = ctypes.CDLL(None).clonefile
    return clone(os.fsencode(src), os.fsencode(dst), 0) == 0


def copy_file(src, dst, *, seal_dest=False):
    src, dst = Path(src), Path(dst)
    directory(dst.parent)
    child(dst.parent, dst.name)
    require(not os.path.lexists(dst), "path-exists")
    created = False
    try:
        with file_reader(src, MEDIA_LIMIT) as (stream, before):
            if sys.platform == "darwin" and clone_file(src, dst):
                created = True
                unchanged(before, src.lstat())
                after = dst.lstat()
                regular(after, False)
                require(after.st_size == before.st_size and not os.path.samestat(before, after), "changed-file")
            else:
                with dst.open("xb") as output:
                    created = True
                    for block in chunks(stream, before.st_size):
                        output.write(block)
                    flush_file(output)
        if seal_dest:
            seal(dst)
    except BaseException:
        if created:
            dst.unlink(missing_ok=True)
        raise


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


def flush_file(stream):
    stream.flush()
    os.fsync(stream.fileno())


def staged(path, data):
    return staged_writer(path, lambda stream: stream.write(data))


@contextmanager
def staged_writer(path, write):
    fd, temp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            write(stream)
            flush_file(stream)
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
