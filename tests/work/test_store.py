from concurrent.futures import ThreadPoolExecutor
import multiprocessing
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import patch

from contracts.generation.canonical import ContractError
from core.store.works.store import WorkStore


def writer(root, variant, barrier, queue):
    store = WorkStore(root, "sample")
    rev, _, state = store.load()
    state[variant]["script"] = store.put(variant.encode())
    barrier.wait(timeout=10)
    try:
        store.commit(rev, state, candidate=dict(variant=variant))
        queue.put(variant)
    except ContractError as error:
        queue.put(error.code)


def contend(root, barrier, rounds):
    store = WorkStore(root, "sample")
    for _ in range(rounds):
        barrier.wait(timeout=20)
        rev, _, state = store.load()
        if rev > 1 and state != {"wide": rev}:
            raise AssertionError((rev, state))
        try:
            store.commit(0, {}, candidate={"id": "shared"})
        except ContractError as error:
            if error.code != "cas-conflict":
                raise
        else:
            raise AssertionError("stale write succeeded")


class Store(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.store = WorkStore(self.root, "sample", create=True)
        self.store.commit(0, dict(wide={}, tall={}))

    def verify(self, queue):
        results = [queue.get(timeout=3), queue.get(timeout=3)]
        self.assertEqual(results.count("cas-conflict"), 1)
        results.remove("cas-conflict")
        rev, _, variants = self.store.load()
        self.assertEqual(rev, 2)
        winner = results[0]
        self.assertEqual(self.store.get(variants[winner]["script"]), winner.encode())
        self.assertEqual(sum(bool(value) for value in variants.values()), 1)
        self.assertEqual(len(list((self.store.path / "candidates").iterdir())), 1)
        self.assertEqual(self.store.load(1)[2], dict(wide={}, tall={}))

    def test_process_cas(self):
        ctx = multiprocessing.get_context("spawn")
        barrier, queue = ctx.Barrier(2), ctx.Queue()
        jobs = [ctx.Process(target=writer, args=(self.root, name, barrier, queue)) for name in ("wide", "tall")]
        for job in jobs:
            job.start()
        for job in jobs:
            job.join(15)
            self.assertEqual(job.exitcode, 0)
        self.verify(queue)
        queue.close()

    def test_thread_cas(self):
        from queue import Queue
        barrier, queue = threading.Barrier(2), Queue()
        with ThreadPoolExecutor(max_workers=2) as pool:
            jobs = [pool.submit(writer, self.root, name, barrier, queue) for name in ("wide", "tall")]
            for job in jobs:
                job.result()
        self.verify(queue)

    def test_atomic_readers(self):
        def commit():
            for rev in range(1, 26):
                self.store.commit(rev, {"wide": rev + 1})
        with ThreadPoolExecutor(max_workers=1) as pool:
            job = pool.submit(commit)
            while not job.done():
                rev, _, variants = self.store.load()
                if rev > 1:
                    self.assertEqual(rev, variants["wide"])
            job.result()
        self.assertEqual(self.store.load()[0], 26)

    def test_atomic_readers_and_candidates(self):
        index = self.store.path / "work.json"
        original = Path.lstat

        def unlinked(path):
            info = original(path)
            if path == index:
                fields = list(info)
                fields[3] = 0  # st_nlink during atomic replacement
                return os.stat_result(fields)
            return info

        with patch.object(Path, "lstat", unlinked):
            self.assertEqual(self.store.load()[0], 1)
        ctx = multiprocessing.get_context("spawn")
        barrier, rounds = ctx.Barrier(5), 25
        jobs = [ctx.Process(target=contend, args=(self.root, barrier, rounds)) for _ in range(4)]
        for job in jobs:
            job.start()
        try:
            for rev in range(1, rounds + 1):
                barrier.wait(timeout=20)
                self.store.commit(rev, {"wide": rev + 1})
            for job in jobs:
                job.join(20)
                self.assertEqual(job.exitcode, 0)
        finally:
            for job in jobs:
                if job.is_alive():
                    job.terminate()
                job.join()
        self.assertEqual(self.store.load()[0], rounds + 1)
        candidate, = (self.store.path / "candidates").iterdir()
        self.assertEqual(candidate.read_bytes(), b'{"expected_rev":0,"result":{"id":"shared"}}')

    def test_tamper_alias_and_collision(self):
        key = self.store.put(b"ok")
        path = self.store.objects / key
        path.write_bytes(b"bad")
        with self.assertRaisesRegex(ContractError, "digest-mismatch"):
            self.store.get(key)
        path.unlink()
        path.symlink_to(self.store.path / "work.json")
        with self.assertRaisesRegex(ContractError, "unsafe-file"):
            self.store.put(b"ok")
        (self.root / "Other").mkdir()
        with self.assertRaisesRegex(ContractError, "path-collision"):
            WorkStore(self.root, "other", create=True)
        with self.assertRaisesRegex(ContractError, "invalid-id"):
            WorkStore(self.root, "../escape", create=True)
