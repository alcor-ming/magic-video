import errno
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from unittest.mock import patch

from contracts.activation import encode
from contracts.generation.canonical import ContractError
from contracts.generation.view import WorkPin
from core.store.generations import native
from core.store.generations.store import RETRY, Store, new_id, write
from distribution.assembly.service import rollback, status, sync
from distribution.launcher import acquire_generation, lease_active, open_work
from .fixture import ASSET, Installation, change


class ActivationHistory(Installation):
    def test_replay_and_conflicting_operation(self):
        b = self.apply("publicP")["pointer"]
        self.store.current.write_bytes((self.store.operations / self.a["operationId"] / "intent.json").read_bytes())
        for action in (lambda: acquire_generation(self.root), lambda: self.apply("publicP"),
                       lambda: sync(self.root, {}), lambda: rollback(self.root, self.a["currentGen"])):
            with self.assertRaisesRegex(ContractError, "seq-regression"):
                action()
        self.assertEqual(status(self.root), dict(error="seq-regression", lastVerified=b["currentGen"]))
        conflict = dict(self.a, operationId=new_id(), seq=b["seq"])
        folder = self.store.operations / conflict["operationId"]
        folder.mkdir()
        write(folder / "intent.json", encode(conflict))
        self.store.current.write_bytes(encode(conflict))
        self.assertEqual(status(self.root, recover=True)["error"], "seq-regression")
        self.assertFalse((folder / "complete").exists())
        row = rollback(self.root, self.a["currentGen"], repair=True)["pointer"]
        self.assertEqual(row["seq"], 3)
        self.observe(row)
        self.assertEqual(self.apply("publicP")["pointer"]["seq"], 4)

    def test_abandoned_intent_reserves_sequence(self):
        def stop(step):
            if step == "before-replace":
                raise InterruptedError

        with self.assertRaises(InterruptedError):
            self.apply("publicP", checkpoint=stop)
        self.observe(self.a)
        self.assertEqual(self.apply("publicP")["pointer"]["seq"], 3)

    def test_corrupt_intent(self):
        b = self.apply("publicP")["pointer"]
        change(self.store.operations / b["operationId"] / "intent.json", b"corrupt")
        with self.assertRaises(ContractError):
            acquire_generation(self.root)
        self.assertEqual(status(self.root), dict(error="invalid-json", lastVerified=self.a["currentGen"]))
        self.store.current.write_bytes(b"corrupt")
        row = rollback(self.root, self.a["currentGen"], repair=True)["pointer"]
        self.assertEqual(row["seq"], 3)
        self.observe(row)

    def test_old_damage_does_not_hide_latest_commit(self):
        b = self.apply("publicP")["pointer"]
        change(self.store.operations / self.a["operationId"] / "intent.json", b"corrupt")
        tail = self.store.operations / b["operationId"] / "complete"
        native.writable(tail)
        tail.unlink()
        self.assertIsNone(status(self.root)["lastVerified"])
        self.assertEqual(status(self.root, recover=True)["lastVerified"], b["currentGen"])
        self.assertEqual(status(self.root), dict(error="invalid-json", lastVerified=b["currentGen"]))
        self.observe(b, b"two")
        row = rollback(self.root, self.a["currentGen"], repair=True)["pointer"]
        self.assertEqual(row["seq"], 3)
        self.observe(row)

    def test_intent_disk_full_and_legacy_empty_directory(self):
        def fail_intent(path, *args):
            if path.name == "intent.json":
                raise OSError(errno.ENOSPC, "disk full")
            write(path, *args)

        with patch("core.store.generations.store.write", fail_intent):
            with self.assertRaises(OSError) as failure:
                self.apply("publicP")
        self.assertEqual(failure.exception.errno, errno.ENOSPC)
        self.assertEqual(list(self.store.operations.iterdir()), [self.store.operations / self.a["operationId"]])
        (self.store.operations / new_id()).mkdir()
        self.observe(self.a)
        report = status(self.root)
        self.assertIn("error", report)
        self.assertEqual(report["lastVerified"], self.a["currentGen"])
        self.store.current.write_bytes(b"corrupt")
        self.assertEqual(status(self.root)["lastVerified"], self.a["currentGen"])
        row = rollback(self.root, self.a["currentGen"], repair=True)["pointer"]
        self.assertEqual(row["seq"], 2)
        self.observe(row)

    def test_corrupt_tail_never_recovered_or_trusted(self):
        b = self.apply("publicP")["pointer"]
        tail = self.store.operations / b["operationId"] / "complete"
        for body in (b"corrupted-tail", encode(self.a), encode(b) + b"\n"):
            change(tail, body)
            with self.assertRaisesRegex(ContractError, "invalid-tail"):
                acquire_generation(self.root)
            for recover in (False, True):
                self.assertEqual(status(self.root, recover), dict(error="invalid-tail", lastVerified=self.a["currentGen"]))
            self.assertEqual(tail.read_bytes(), body)
        self.store.current.write_bytes(b"corrupt")
        self.assertEqual(status(self.root)["lastVerified"], self.a["currentGen"])
        row = rollback(self.root, self.a["currentGen"], repair=True)["pointer"]
        self.assertEqual(row["seq"], 3)
        self.observe(row)


class Visibility(Installation):
    def test_01_racing_tracks_and_aba(self):
        self.repo.commit(["R"], b"second")
        barrier = threading.Barrier(2)

        def writer(name):
            try:
                return self.apply(name, checkpoint=lambda step: barrier.wait(10) if step == "staged" else None)
            except ContractError as exc:
                return exc.code

        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(writer, ("R", "publicP")))
        self.assertEqual(results.count("activation-conflict"), 1)
        winner = next(x for x in results if isinstance(x, dict))
        self.assertEqual(winner["pointer"]["seq"], 2)
        self.observe(winner["pointer"], b"two" if winner["changed"] == ["publicP"] else b"one")
        both = self.apply("publicP" if winner["changed"] == ["R"] else "R")
        self.observe(both["pointer"], b"two")
        with acquire_generation(self.root) as latest:
            self.assertEqual(latest.asset("asset://public/runtime/version"), b"second")
        back = rollback(self.root, self.a["currentGen"])["pointer"]
        with self.assertRaisesRegex(ContractError, "activation-conflict"):
            self.store.activate(self.a, both["pointer"]["currentGen"], both["pointer"]["manifestRef"], {})
        self.observe(back)

    def test_02_reader_during_selection(self):
        entered, resume = threading.Event(), threading.Event()

        def block(step):
            if step == "before-replace":
                entered.set()
                self.assertTrue(resume.wait(10))

        self.observe(self.a)
        with ThreadPoolExecutor(2) as pool:
            write = pool.submit(self.apply, "publicP", checkpoint=block)
            self.assertTrue(entered.wait(10))
            read = pool.submit(acquire_generation, self.root)
            self.assertFalse(read.done())
            resume.set()
            b = write.result()["pointer"]
            with read.result() as reader:
                self.assertEqual(reader.view.generation_id, b["currentGen"])
                self.assertEqual(reader.asset(ASSET), b"two")
        self.observe(b, b"two")

    def test_reader_holds_selection_until_lease_exists(self):
        staged, selected, activating = (threading.Event() for _ in range(3))
        original_select, original_activate = Store.selected, Store.activate

        def checkpoint(step):
            if step == "staged":
                staged.set()
                self.assertTrue(selected.wait(10))

        def selecting(store):
            row = original_select(store)
            if staged.is_set() and not selected.is_set():
                selected.set()
                self.assertTrue(activating.wait(10))
                with store.lock.open("r+b") as other:
                    with self.assertRaises(BlockingIOError):
                        with native.locked(other, wait=False):
                            self.fail("selection lock released before lease")
            return row

        def activating_writer(store, *args, **kwargs):
            activating.set()
            return original_activate(store, *args, **kwargs)

        with patch.object(Store, "selected", selecting), patch.object(Store, "activate", activating_writer):
            with ThreadPoolExecutor(1) as pool:
                writer = pool.submit(self.apply, "publicP", checkpoint=checkpoint)
                self.assertTrue(staged.wait(10))
                with acquire_generation(self.root) as reader:
                    b = writer.result()["pointer"]
                    self.assertTrue(lease_active(self.root, self.a["currentGen"], reader.session_id))
                    self.assertEqual(reader.asset(ASSET), b"one")
        self.observe(b, b"two")

    def test_03_child_crash_and_lazy_lease(self):
        self.assertTrue(lease_active(self.root, self.a["currentGen"], self.old.session_id))
        b = self.apply("publicP")["pointer"]
        self.observe(b, b"two")
        marker = self.base / "job"
        child = self.child("""
import os, sys
from pathlib import Path
from distribution.launcher import acquire_generation
reader = acquire_generation(sys.argv[1])
assert reader.asset("asset://public/stage/terrace") == b"two"
Path(sys.argv[2]).write_text(reader.session_id)
os._exit(37)
""", marker)
        self.assertEqual(child.returncode, 37)
        self.assertFalse(lease_active(self.root, b["currentGen"], marker.read_text()))
        with acquire_generation(self.root) as preview:
            row = rollback(self.root, self.a["currentGen"])["pointer"]
            self.assertEqual(preview.asset(ASSET), b"two")
            self.observe(row)

    def test_04_busy_unknown_and_real_handles(self):
        attempts = []

        def busy(source, target, initial):
            self.assertEqual(target.read_bytes(), encode(self.a))
            attempts.append(initial)
            exc = OSError(errno.EBUSY, "sharing violation")
            exc.winerror = 32
            raise exc

        with self.assertRaisesRegex(ContractError, "pointer-busy"):
            self.apply("publicP", replace=busy)
        self.assertEqual(attempts, [False] * (len(RETRY) + 1))
        self.observe(self.a)

        def ambiguous(source, target, initial):
            native.replace(source, target, initial)
            raise OSError(errno.EIO, "lost answer")

        if os.name == "nt":
            with native.shared(self.store.current, 3):
                with self.assertRaisesRegex(ContractError, "pointer-busy"):
                    self.apply("publicP")
            with native.shared(self.store.current, 0):
                with self.assertRaisesRegex(ContractError, "pointer-busy"):
                    acquire_generation(self.root)
            self.observe(self.a)
        with native.shared(self.store.current) as held:
            b = self.apply("publicP", replace=ambiguous)["pointer"]
            self.assertEqual(held.read(), encode(self.a))
        self.observe(b, b"two")

    def test_05_missing_candidate_and_installed_object(self):
        def drop(step):
            if step == "staged":
                item = next(p for p in (self.store.managed / "objects/public").iterdir() if p.read_bytes() == b"two")
                native.writable(item)
                item.unlink()

        with self.assertRaisesRegex(ContractError, "missing-object"):
            self.apply("publicP", checkpoint=drop)
        self.observe(self.a)
        b = self.apply("publicP")["pointer"]
        drop("staged")
        with self.assertRaisesRegex(ContractError, "missing-object"):
            acquire_generation(self.root)
        self.assertEqual(self.store.selected(), b)
        self.assertEqual(self.old.asset(ASSET), b"one")
        self.observe(rollback(self.root, self.a["currentGen"])["pointer"])

    def test_06_permission_failure(self):
        with patch("distribution.assembly.service.tempfile.mkdtemp", side_effect=PermissionError()):
            with self.assertRaises(PermissionError):
                self.apply("publicP")
        self.assertTrue(any(b"permission-denied" in p.read_bytes() for p in (self.store.state / "attempts").iterdir()))
        self.observe(self.a)

    def test_07_disk_full(self):
        def full(path, *args):
            if path.suffix == ".tmp":
                raise OSError(errno.ENOSPC, "disk full")
            write(path, *args)

        with patch("core.store.generations.store.write", full):
            with self.assertRaises(OSError) as error:
                self.apply("publicP")
        self.assertEqual(error.exception.errno, errno.ENOSPC)
        self.observe(self.a)

    def crash(self, step):
        result = self.child("""
import os, sys
from distribution.assembly.service import sync
sync(sys.argv[1], {"publicP": (sys.argv[2], "HEAD")}, apply=True,
     checkpoint=lambda phase: os._exit(39) if phase == sys.argv[3] else None)
""", self.repo.path, step)
        self.assertEqual(result.returncode, 39)

    def test_08_orphan_candidate(self):
        self.crash("staged")
        self.assertEqual(status(self.root, recover=True)["pointer"], self.a)
        self.observe(self.a)
        self.observe(self.apply("publicP")["pointer"], b"two")

    def test_09_commit_without_tail(self):
        self.crash("after-replace")
        row = self.store.selected()
        self.assertEqual(row["seq"], 2)
        tail = self.store.operations / row["operationId"] / "complete"
        self.assertFalse(tail.exists())
        self.observe(row, b"two")
        self.assertEqual(status(self.root, recover=True)["pointer"], row)
        self.assertEqual(tail.read_bytes(), encode(row))
        self.observe(row, b"two")

    def test_10_invalid_combinations(self):
        def duplicate(spec, lock):
            spec["rules"]["slots"] = [dict(id="set.backdrop", binding=dict(
                id="standard", interface="backdrop", major=1, provides=["stage"]))]

        for code, edit in [
            ("incompatible-api", lambda s, l: s["requires"].update(stage="v2")),
            ("missing-capability", lambda s, l: s["requires"].update(capabilities=["other"])),
            ("boundary-relaxed", lambda s, l: s["rules"].update(boundaries=[dict(id="delivery.manual", required=False)])),
            ("duplicate-registration", duplicate),
        ]:
            ref = self.repo.commit(["publicP"], b"bad", edit)
            with self.assertRaisesRegex(ContractError, code):
                sync(self.root, {"publicP": (self.repo.path, ref)}, apply=True)
            self.observe(self.a)
        with self.assertRaisesRegex(ContractError, "private-pack-missing"):
            sync(self.root, {}, profile="personal", apply=True)
        with self.assertRaisesRegex(ContractError, "private-pack-invalid"):
            self.apply("privateP", profile="personal", private_digest="0" * 64)
        self.observe(self.a)

    def test_11_corrupt_bytes_and_explicit_repair(self):
        b = self.apply("publicP")["pointer"]
        folder = self.store.generation(b["currentGen"])
        with acquire_generation(self.root) as reader:
            path = next(p for p in (self.store.managed / "objects/public").iterdir() if p.read_bytes() == b"two")
            for item in (path, folder / "manifest.json", folder / "receipt.json", folder / "rules.json"):
                original = item.read_bytes()
                change(item, b"bad")
                if item == path:
                    with self.assertRaisesRegex(ContractError, "digest-mismatch"):
                        reader.asset(ASSET)
                with self.assertRaises(ContractError):
                    acquire_generation(self.root)
                self.assertEqual(status(self.root)["lastVerified"], self.a["currentGen"])
                self.assertEqual(self.store.selected(), b)
                self.assertEqual(self.old.asset(ASSET), b"one")
                change(item, original)
        for body in [b"bad", encode(dict(b, seq=True)), encode(dict(b, currentGen="../escape")),
                     encode(dict(b, operationId="0" * 32))]:
            self.store.current.write_bytes(body)
            with self.assertRaises((ContractError, FileNotFoundError)):
                acquire_generation(self.root)
            self.assertEqual(status(self.root)["lastVerified"], b["currentGen"])
            self.assertEqual(self.store.current.read_bytes(), body)
        row = rollback(self.root, self.a["currentGen"], repair=True)["pointer"]
        self.assertGreater(row["seq"], b["seq"])
        self.observe(row)

    def test_12_unmanaged_collision(self):
        for name in ("AGENTS.md", "state", "managed"):
            root = self.base / ("foreign-" + name)
            root.mkdir()
            item = root / name
            item.write_bytes(b"mine")
            with self.assertRaises((ContractError, OSError)):
                sync(root, self.repo.sources(), apply=True)
            self.assertEqual(item.read_bytes(), b"mine")
            self.assertEqual(list(root.iterdir()), [item])
        candidate = sync(self.base / "other", self.repo.sources(), apply=True)["pointer"]
        item = self.store.generation(candidate["currentGen"])
        item.mkdir()
        (item / "mine").write_bytes(b"mine")
        with self.assertRaises((OSError, ContractError)):
            self.apply()
        self.assertEqual((item / "mine").read_bytes(), b"mine")
        self.observe(self.a)

    def test_13_pin_after_rollback(self):
        works = self.root / "works"
        works.mkdir()
        old = WorkPin.bind("old", "wide", self.old.view)
        b = self.apply("publicP")["pointer"]
        self.observe(b, b"two")
        with acquire_generation(self.root) as new:
            pin = WorkPin.bind("new", "wide", new.view)
            file = works / "pin"
            file.write_text(pin.canonical_json())
            row = rollback(self.root, self.a["currentGen"])["pointer"]
            self.assertEqual(open_work(new, pin, "new", "wide"), new.view)
        self.assertEqual(file.read_text(), pin.canonical_json())
        with acquire_generation(self.root) as back:
            with self.assertRaisesRegex(ContractError, "generation-missing"):
                open_work(back, pin, "new", "wide")
            with self.assertRaisesRegex(ContractError, "pin-mismatch"):
                open_work(back, replace(old, rules_digest="0" * 64), "old", "wide")
            self.assertEqual(open_work(back, old, "old", "wide"), self.old.view)
        self.observe(row)
