import errno

from contracts.activation import encode
from contracts.generation.canonical import ContractError
from core.store.generations import native
from distribution.assembly.service import rollback, status
from distribution.launcher import acquire_generation
from .fixture import Installation


class Transport(Installation):
    def test_unclassified_result_never_retries_or_deletes(self):
        calls = []

        def uncertain(source, target, initial):
            calls.append(1)
            target.write_bytes(b"unreadable")
            raise OSError(errno.EBUSY, "transport interrupted")

        with self.assertRaisesRegex(ContractError, "switch-unknown"):
            self.apply("publicP", replace=uncertain)
        self.assertEqual(calls, [1])
        self.assertEqual(self.store.current.read_bytes(), b"unreadable")
        self.assertEqual(status(self.root)["lastVerified"], self.a["currentGen"])
        self.observe(rollback(self.root, self.a["currentGen"], repair=True)["pointer"])

    def test_lost_pointer_never_becomes_first_install(self):
        self.store.current.rename(self.base / "lost")
        with self.assertRaisesRegex(ContractError, "missing-pointer"):
            self.apply("publicP")
        with self.assertRaisesRegex(ContractError, "missing-pointer"):
            acquire_generation(self.root)
        row = rollback(self.root, self.a["currentGen"], repair=True)["pointer"]
        self.assertEqual(row["seq"], 2)
        self.observe(row)

    def test_replacement_keeps_lock_identity(self):
        inode = self.store.lock.stat().st_ino
        failures = []

        def retry(source, target, initial):
            self.assertEqual(source.parent, target.parent)
            self.assertEqual(target.read_bytes(), encode(self.a))
            if not failures:
                failures.append(True)
                raise OSError(errno.EBUSY, "retry")
            native.replace(source, target, initial)

        row = self.apply("publicP", replace=retry)["pointer"]
        self.assertEqual(inode, self.store.lock.stat().st_ino)
        self.observe(row, b"two")
