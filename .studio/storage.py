"""Scoped snapshot dependencies and conservative owned-job cleanup."""
from __future__ import annotations

from contextlib import ExitStack, contextmanager
import errno
import hashlib
import json
import os
from pathlib import Path, PureWindowsPath
import re
import shutil
import stat
import sys
import unicodedata

from visual_plan import Composition, validate_dependencies


class StorageError(ValueError):
    pass


def process_stopped(pid: int) -> bool:
    if type(pid) is not int or pid <= 0:
        return False
    if sys.platform == "win32":
        if pid > 0xFFFFFFFF:
            return False
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
        kernel.WaitForSingleObject.restype = wintypes.DWORD
        kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
        kernel.CloseHandle.restype = wintypes.BOOL
        handle = kernel.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE, never process mutation.
        if not handle:
            return ctypes.get_last_error() == 87  # Nonexistent PID; access-denied remains unknown.
        try:
            return kernel.WaitForSingleObject(handle, 0) == 0
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    except (PermissionError, OSError):
        pass
    return False


def _is_reparse_or_link(info):
    return stat.S_ISLNK(info.st_mode) or bool(
        getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def _relative_parts(relative):
    if (not isinstance(relative, str) or not relative or '\x00' in relative
            or Path(relative).anchor or PureWindowsPath(relative).anchor or ':' in relative):
        raise StorageError('Expected a relative dependency path')
    parts = Path(relative).parts
    if not parts or '..' in parts:
        raise StorageError('Dependency escaped its root')
    return parts


def scoped_path(root: Path, relative: str) -> Path:
    path = root.resolve()
    for part in _relative_parts(relative):
        path /= part
        try:
            info = os.lstat(path)
        except FileNotFoundError:
            continue
        if _is_reparse_or_link(info):
            raise StorageError('Linked dependencies are not allowed')
    return path


def _open_posix(path, flags, parent=None):
    try:
        return os.open(path, flags | os.O_NOFOLLOW, dir_fd=parent)
    except OSError as error:
        if error.errno in (errno.ELOOP, errno.ENOTDIR, errno.ENXIO, errno.ENODEV, errno.EOPNOTSUPP):
            raise StorageError('Linked or irregular dependency path') from error
        raise


class _PosixDirectory:
    def __init__(self, fd):
        self.fd = fd

    def read_file(self, relative):
        *parents, name = _relative_parts(relative)
        with ExitStack() as stack:
            fd = self.fd
            for part in parents:
                fd = _open_posix(part, os.O_RDONLY | os.O_DIRECTORY, fd)
                stack.callback(os.close, fd)
            file_fd = _open_posix(name, os.O_RDONLY | os.O_NONBLOCK, fd)
            stack.callback(os.close, file_fd)
            info = os.fstat(file_fd)
            if stat.S_ISDIR(info.st_mode):
                raise IsADirectoryError(relative)
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise StorageError('Expected an unlinked regular dependency file')
            with os.fdopen(file_fd, 'rb', closefd=False) as stream:
                data = stream.read()
        return data, hashlib.sha256(data).hexdigest()


class _WindowsDirectory:
    def __init__(self, root, parts, stack):
        import ctypes
        from ctypes import wintypes

        class FileInformation(ctypes.Structure):
            _fields_ = [('attributes', wintypes.DWORD), ('created', wintypes.FILETIME),
                        ('accessed', wintypes.FILETIME), ('written', wintypes.FILETIME),
                        ('volume', wintypes.DWORD), ('size_high', wintypes.DWORD),
                        ('size_low', wintypes.DWORD), ('links', wintypes.DWORD),
                        ('index_high', wintypes.DWORD), ('index_low', wintypes.DWORD)]

        self.ctypes = ctypes
        self.info_type = FileInformation
        self.kernel = kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        kernel.CreateFileW.argtypes = (wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                                     wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE)
        kernel.CreateFileW.restype = wintypes.HANDLE
        kernel.GetFileInformationByHandle.argtypes = (wintypes.HANDLE, ctypes.POINTER(FileInformation))
        kernel.GetFileInformationByHandle.restype = wintypes.BOOL
        kernel.GetFinalPathNameByHandleW.argtypes = (wintypes.HANDLE, wintypes.LPWSTR, wintypes.DWORD, wintypes.DWORD)
        kernel.GetFinalPathNameByHandleW.restype = wintypes.DWORD
        kernel.GetFileType.argtypes = (wintypes.HANDLE,)
        kernel.GetFileType.restype = wintypes.DWORD
        kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
        kernel.CloseHandle.restype = wintypes.BOOL
        self.path = self._directories(root, parts, stack, include_root=True)

    def _open(self, path, access):
        # Deny delete sharing while the handle is held, including rename of each directory.
        handle = self.kernel.CreateFileW(str(path), access, 0x03, None, 3, 0x02200000, None)
        if handle == self.ctypes.c_void_p(-1).value:
            raise self.ctypes.WinError(self.ctypes.get_last_error())
        return handle

    def _information(self, handle):
        info = self.info_type()
        if not self.kernel.GetFileInformationByHandle(handle, self.ctypes.byref(info)):
            raise self.ctypes.WinError(self.ctypes.get_last_error())
        if info.attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise StorageError('Linked dependencies are not allowed')
        return info

    def _check_path(self, handle, path):
        name = self.ctypes.create_unicode_buffer(32768)
        size = self.kernel.GetFinalPathNameByHandleW(handle, name, len(name), 0)
        if not 0 < size < len(name):
            raise StorageError('Cannot verify dependency handle path')
        actual = name.value
        if actual.startswith('\\\\?\\UNC\\'):
            actual = '\\\\' + actual[8:]
        elif actual.startswith('\\\\?\\'):
            actual = actual[4:]
        if PureWindowsPath(actual) != PureWindowsPath(path):
            raise StorageError('Dependency handle path changed')

    def _directories(self, root, parts, stack, *, include_root=False):
        path = root
        for part in (('', *parts) if include_root else parts):
            path /= part
            handle = self._open(path, 0x80)  # FILE_READ_ATTRIBUTES
            stack.callback(self.kernel.CloseHandle, handle)
            if not self._information(handle).attributes & stat.FILE_ATTRIBUTE_DIRECTORY:
                raise StorageError('Expected a dependency directory')
            self._check_path(handle, path)
        return path

    def read_file(self, relative):
        import msvcrt

        *parts, name = _relative_parts(relative)
        with ExitStack() as stack:
            path = self._directories(self.path, parts, stack) / name
            handle = self._open(path, 0x80000000)  # GENERIC_READ
            try:
                info = self._information(handle)
                if info.attributes & stat.FILE_ATTRIBUTE_DIRECTORY:
                    raise IsADirectoryError(relative)
                if self.kernel.GetFileType(handle) != 1 or info.links != 1:
                    raise StorageError('Expected an unlinked regular dependency file')
                self._check_path(handle, path)
                fd = msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY)
            except BaseException:
                self.kernel.CloseHandle(handle)
                raise
            stack.callback(os.close, fd)
            with os.fdopen(fd, 'rb', closefd=False) as stream:
                data = stream.read()
        return data, hashlib.sha256(data).hexdigest()


@contextmanager
def open_verified_dir(root: Path, relative: str = ''):
    """Keep the directory identity fixed for all member reads in the context."""
    root = root.resolve()
    parts = _relative_parts(relative) if relative != '' else ()
    with ExitStack() as stack:
        if sys.platform == 'win32':
            yield _WindowsDirectory(root, parts, stack)
        else:
            fd = _open_posix(root, os.O_RDONLY | os.O_DIRECTORY)
            stack.callback(os.close, fd)
            for part in parts:
                child = _open_posix(part, os.O_RDONLY | os.O_DIRECTORY, fd)
                stack.callback(os.close, child)
                fd = child
            yield _PosixDirectory(fd)


def read_verified_file(root: Path, relative: str) -> tuple[bytes, str]:
    with open_verified_dir(root) as directory:
        return directory.read_file(relative)


COVER_SUFFIXES = frozenset({'.png', '.jpg', '.jpeg', '.webp'})


def fs_alias_key(name):
    return unicodedata.normalize('NFC', unicodedata.normalize('NFC', name.rstrip(' .')).casefold())


def validate_final_member_name(name, *, allow_reserved=False, allow_description=False):
    if (not isinstance(name, str) or name in ('', '.', '..') or name.endswith((' ', '.'))
            or re.search(r'[\x00-\x1f/\\:<>"|?*]', name)
            or re.fullmatch(r'(?i)(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?', name)):
        raise ValueError('Invalid Final package member name')
    alias = fs_alias_key(name)
    if alias == fs_alias_key('简介.md'):
        if allow_description and name == '简介.md':
            return name
    elif alias in ('final.mp4', 'manifest.json', 'package.json', 'history'):
        if allow_reserved:
            return name
    elif Path(name).suffix.lower() in COVER_SUFFIXES and not name.startswith('.'):
        return name
    raise ValueError('Invalid Final package member name: ' + name)


def is_sha256(value):
    return isinstance(value, str) and re.fullmatch(r'[a-f0-9]{64}', value) is not None


def validate_package_schema(package):
    if (not isinstance(package, dict) or set(package) != {'schema_version', 'covers', 'description', 'missing'}
            or type(package['schema_version']) is not int or package['schema_version'] != 1
            or not isinstance(package['covers'], list)):
        raise ValueError('Invalid Final package schema')
    aliases = set()
    for item in package['covers']:
        if not isinstance(item, dict) or set(item) != {'file', 'sha256', 'source'} or not is_sha256(item['sha256']):
            raise ValueError('Invalid Final package cover')
        alias = fs_alias_key(validate_final_member_name(item['file']))
        _relative_parts(item['source'])
        if alias in aliases:
            raise ValueError('Duplicate Final package cover')
        aliases.add(alias)
    description = package['description']
    if description is not None and (not isinstance(description, dict) or set(description) != {'file', 'sha256'}
                                    or not is_sha256(description['sha256']) or description['file'] != '简介.md'):
        raise ValueError('Invalid Final package description')
    if package['missing'] != ([] if aliases else ['cover']) + ([] if description else ['description']):
        raise ValueError('Invalid Final package missing roles')
    return package


def snapshot_files(project: Path) -> tuple[str, ...] | None:
    """Explicit dynamic entries supplement the existing literal-reference parser."""
    project = project.resolve()
    config = project / "project-config.json"
    if not config.is_file():
        return None
    try:
        metadata = json.loads(config.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None  # Historical snapshots did not require a structured config.
    if not isinstance(metadata, dict):
        return None
    entries = metadata.get("snapshot_dependencies")
    if entries is None:
        return None
    if not isinstance(entries, list) or not all(isinstance(item, str) for item in entries):
        raise StorageError("snapshot_dependencies must be a list of local files")
    files = {"DESIGN.md", "project-config.json"}
    for entry in ("index.html", *entries):
        scoped_path(project, entry)
        files.update(validate_dependencies(project, entry=entry,
                                            check_path=lambda path: scoped_path(project, path.relative_to(project).as_posix())))
    if (project / "appearance-lock.json").exists():
        from component_harness import OPTIONAL_SNAPSHOT_ITEMS
        for name in OPTIONAL_SNAPSHOT_ITEMS:
            item = scoped_path(project, name)
            if item.is_file():
                files.add(name)
            elif item.is_dir():
                files.update(child.relative_to(project).as_posix() for child in item.rglob("*") if child.is_file())
    for name in files:
        path = scoped_path(project, name)
        if not path.is_file():
            raise StorageError(f"Missing dependency: {name}")
        if any(part in {"node_modules", ".cache", ".git"} for part in path.relative_to(project).parts):
            raise StorageError("Snapshot cannot depend on install or build caches")
        if path.suffix == ".html" and any("srcset" in attrs or "imagesrcset" in attrs
                                         for _, attrs in Composition(path.read_text(encoding="utf-8")).nodes):
            raise StorageError("Snapshot closure does not support responsive srcset; use explicit local src")
    return tuple(sorted(files))


def reclaim(runtime: Path, records: list[dict], references: set[str]) -> list[str]:
    """Caller holds the Work runtime lock; unknown or failed jobs are retained."""
    removed = []
    for record in records:
        if record.get("state") != "succeeded" or record.get("rebuildable") is not True:
            continue
        relative = record.get("path")
        path = scoped_path(runtime, relative)
        if any(path == scoped_path(runtime, ref) or scoped_path(runtime, ref).is_relative_to(path)
               or path.is_relative_to(scoped_path(runtime, ref)) for ref in references):
            continue
        pid = record.get("pid")
        if pid is not None and not process_stopped(pid):
            continue
        if path.is_dir():
            if any(child.is_symlink() for child in path.rglob("*")):
                raise StorageError("Cleanup tree contains a link")
            remove_tree(path)
        elif path.is_file():
            path.unlink()
        else:
            continue
        removed.append(relative)
    return removed


def remove_tree(path: Path) -> None:
    """Delete a reclaimable tree. Windows refuses to delete read-only entries (copies of frozen drafts)."""
    for directory, folders, files in os.walk(path):
        for name in folders + files:
            entry = os.path.join(directory, name)
            if not os.path.islink(entry):
                os.chmod(entry, stat.S_IMODE(os.lstat(entry).st_mode) | stat.S_IWRITE)
    os.chmod(path, stat.S_IMODE(os.lstat(path).st_mode) | stat.S_IWRITE)
    shutil.rmtree(path)
