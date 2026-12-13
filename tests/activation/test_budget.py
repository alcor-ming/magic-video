"""python3 -B -m tests.activation.test_budget"""
import errno
import json
import math
import tempfile
import time
import unittest
from pathlib import Path

from core.store.generations import native
from core.store.generations.store import elapsed
from distribution.assembly.service import sync
from distribution.launcher import acquire_generation
from .fixture import ASSET, Repo


class IncrementalBudget(unittest.TestCase):
    def test_twenty_hot_updates(self):
        with tempfile.TemporaryDirectory() as temp:
            repo = Repo(Path(temp) / "source")
            root = Path(temp) / "target"
            cold = sync(root, repo.sources(), apply=True)["metrics"]
            hot = []
            generations = set()
            for index in range(20):
                data = ("scene %03d\n" % index).encode() * 1024
                self.assertLess(len(data), 5 << 20)
                repo.commit(["publicP"], data)
                result = sync(root, repo.sources("publicP"), apply=True)
                row = result["metrics"]
                self.assertEqual(result["changed"], ["publicP"])
                start = time.perf_counter()
                with acquire_generation(root) as reader:
                    self.assertEqual(reader.asset(ASSET), data)
                    generations.add(reader.view.generation_id)
                row["first_open"] = elapsed(start)
                hot.append(row)
            self.assertEqual(len(generations), 20)
            start = time.perf_counter()
            noop = sync(root, repo.sources("publicP"), apply=True)
            noop_ms = elapsed(start)
            self.assertNotIn("metrics", noop)
            attempts = []

            def delayed(src, dst, initial):
                attempts.append(1)
                if len(attempts) <= 2:
                    raise OSError(errno.EBUSY, "busy")
                native.replace(src, dst, initial)

            repo.commit(["publicP"], b"after retry")
            delayed_ms = sync(root, repo.sources("publicP"), apply=True, replace=delayed)["metrics"]
            self.assertEqual(len(attempts), 3)
            p95 = {key: round(sorted(row[key] for row in hot)[math.ceil(.95 * len(hot)) - 1], 3)
                   for key in hot[0]}
            maximum = max(row["switch"] for row in hot)
            print("J9 ms", json.dumps(dict(n=len(hot), delta=len(data), p95=p95, maxSwitch=round(maximum, 3),
                  cold=round(cold["total"], 3), noop=round(noop_ms, 3), retry=round(delayed_ms["switch"], 3))))
            self.assertLessEqual(p95["total"], 5000)
            self.assertLessEqual(maximum, 200)


if __name__ == "__main__":
    unittest.main()
