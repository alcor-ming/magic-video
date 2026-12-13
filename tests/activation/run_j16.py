import ctypes
import os
import platform
import sys
import tempfile
import unittest
from pathlib import Path


def local_ntfs(folder):
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    volume, filesystem = ctypes.create_unicode_buffer(1024), ctypes.create_unicode_buffer(64)
    return (kernel.GetVolumePathNameW(str(folder), volume, len(volume))
            and kernel.GetDriveTypeW(volume.value) == 3
            and kernel.GetVolumeInformationW(volume.value, None, 0, None, None, None, filesystem, len(filesystem))
            and filesystem.value == "NTFS")


def main():
    root = Path(__file__).resolve().parent
    if (sys.platform != "win32" or platform.machine().lower() not in ("amd64", "x86_64")
            or sys.maxsize <= 2**32 or not local_ntfs(root)):
        print("DEFERRED_WINDOWS: requires native win32-x64 on local NTFS")
        return 2
    os.chdir(root)
    from tests.activation.windows_j16_pack import validate
    validate(root)
    tempfile.tempdir = os.environ["TMP"] = os.environ["TEMP"] = os.environ["TMPDIR"] = str(root)
    tests = ["tests.activation.test_" + name for name in ("admin", "faults", "transport", "budget")]
    suite = unittest.defaultTestLoader.loadTestsFromNames(tests)
    print("J16", sys.platform, platform.machine(), "local NTFS", sys.version)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    return int(not result.wasSuccessful() or bool(result.skipped) or result.testsRun < 23)


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    sys.exit(main())
