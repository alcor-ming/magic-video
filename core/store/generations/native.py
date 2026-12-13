"""Short shared reads, handle-owned locks and same-directory publication."""
import os
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from contracts.generation.canonical import require

if os.name == "nt":
    import ctypes as ct
    from ctypes import wintypes as wt
    import msvcrt

    kernel = ct.WinDLL("kernel32", use_last_error=True)

    security = ct.WinDLL("advapi32", use_last_error=True)

    def api(name, result, *args, library=kernel):
        call = getattr(library, name)
        call.argtypes, call.restype = args, result
        return call

    H, D, W, P = wt.HANDLE, wt.DWORD, wt.LPCWSTR, wt.LPVOID
    create = api("CreateFileW", H, W, D, D, P, D, D, H)
    close = api("CloseHandle", wt.BOOL, H)
    lock_file = api("LockFileEx", wt.BOOL, H, D, D, D, D, P)
    unlock_file = api("UnlockFileEx", wt.BOOL, H, D, D, D, P)
    replace_file = api("ReplaceFileW", wt.BOOL, W, W, W, D, P, P)
    move_file = api("MoveFileExW", wt.BOOL, W, W, D)

    descriptor = api("ConvertStringSecurityDescriptorToSecurityDescriptorW", wt.BOOL, W, D, P, P, library=security)
    set_security = api("SetFileSecurityW", wt.BOOL, W, D, P, library=security)
    free = api("LocalFree", P, P)

    def directory_acl(path, restrict):
        # Restrict creation on this new directory only. OWNER RIGHTS retains WRITE_DAC for recovery.
        deny = "(D;;0x6;;;WD)" if restrict else ""
        sd = P()
        check(descriptor("D:P" + deny + "(A;;FA;;;OW)", 1, ct.byref(sd), None))
        try:
            check(set_security(str(path), 4, sd))
        finally:
            free(sd)

    def check(success):
        if not success:
            raise ct.WinError(ct.get_last_error())

    @contextmanager
    def shared(path, share=7):
        handle = create(str(path), 0x80000000, share, None, 3, 0x00200000, None)
        check(handle != ct.c_void_p(-1).value)
        try:
            fd = msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY)
        except Exception:
            close(handle)
            raise
        with os.fdopen(fd, "rb") as stream:
            yield stream

    @contextmanager
    def locked(stream, wait=True):
        handle = msvcrt.get_osfhandle(stream.fileno())
        offset = ct.create_string_buffer(32)
        if not lock_file(handle, 2 if wait else 3, 0, 1, 0, offset):
            if not wait and ct.get_last_error() == 33:
                raise BlockingIOError()
            raise ct.WinError(ct.get_last_error())
        try:
            yield
        finally:
            check(unlock_file(handle, 0, 1, 0, offset))

    def replace(source, target, initial):
        if initial:
            check(move_file(str(source), str(target), 8))
        else:
            check(replace_file(str(target), str(source), None, 0, None, None))
else:
    import fcntl

    def shared(path):
        return os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb")

    @contextmanager
    def locked(stream, wait=True):
        fcntl.flock(stream, fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))
        try:
            yield
        finally:
            fcntl.flock(stream, fcntl.LOCK_UN)

    def replace(source, target, initial):
        os.replace(source, target)


def flush_dir(path):
    if os.name != "nt":
        fd = os.open(path, os.O_DIRECTORY | os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def seal(path):
    if path.is_dir():
        flush_dir(path)
        if os.name == "nt":
            directory_acl(path, True)
            probe = path / uuid4().hex
            try:
                with probe.open("xb"):
                    pass
            except PermissionError:
                return
            probe.unlink()
            directory_acl(path, False)
            require(False, "unsupported-seal")
        path.chmod(0o555)
    else:
        path.chmod(0o444)
        if os.name == "nt":
            try:
                with path.open("r+b"):
                    pass
            except PermissionError:
                return
            require(False, "unsupported-seal")
    require(not path.stat().st_mode & 0o222, "unsupported-seal")


def writable(path):
    if os.name == "nt" and os.path.isdir(path):
        directory_acl(path, False)
    else:
        Path(path).chmod(0o700 if os.path.isdir(path) else 0o600)
