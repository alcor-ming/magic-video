from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from apps.creator.entry.commands import BUILTINS, CORE, DELIVERY, commands
from contracts.generation.canonical import ContractError
from distribution import launcher
from distribution.assembly.service import rollback, sync
from distribution.assembly.source import verify_source
from tests.activation.fixture import ASSET
from .fixture import Managed


class Generations(Managed):
    def test_j9_sync_adopt_rollback(self):
        self.ready()
        self.accept_cover()
        first = self.cli("show")
        old = self.initial["currentGen"]
        self.repo.commit(["publicP"], b"changed", self.configure)
        updated = sync(self.gen, self.repo.sources("publicP"), apply=True)["pointer"]
        self.cli("show", error="generation-missing")
        delta = self.cli("adopt", "--to", self.gen, "--dry-run")
        self.assertEqual(delta["assets"], [ASSET])
        self.assertEqual(self.store.index()["rev"], first["rev"])
        self.cli("adopt", "--to", self.gen, "--apply")
        second = self.cli("show")
        self.assertEqual(second["pin"]["generation_id"], updated["currentGen"])
        self.assertEqual(second["derived"]["alignment"], first["derived"]["alignment"])
        self.assertEqual(second["accepted"]["cover"], first["accepted"]["cover"])
        rollback(self.gen, old)
        self.cli("show", error="generation-missing")
        self.cli("adopt", "--to", self.gen, "--apply")
        self.assertEqual(self.cli("show")["pin"], first["pin"])
        rev, _, items = self.store.load()
        items["wide"]["pin"]["rules_digest"] = "f"*64
        self.store.commit(rev, items)
        self.cli("show", error="pin-mismatch")

    def test_cross_root_profile_and_rules(self):
        self.ready()
        self.accept_cover()
        other = self.base / "target"
        private = verify_source("privateP", self.repo.path)
        sync(other, self.repo.sources("R", "publicP", "privateP"), profile="personal",
             private_digest=private.pin, apply=True)
        self.cli("adopt", "--to", other, "--apply", error="profile-mismatch")
        sync(other, {}, profile="public", work={"defaults": [{"id": "preview.scale", "value": 85}]}, apply=True)
        change = self.cli("adopt", "--to", other, "--apply")
        self.assertIn("rules", change["changed"])
        self.assertIn("cover", change["invalidatedAcceptances"])
        self.gen = other
        self.assertEqual(self.cli("show", "--rules")["rules"]["defaults"]["preview.scale"], 85)

    def test_lease_lifetime_and_cas(self):
        self.ready()
        opened = []
        original = launcher.acquire_generation

        def observe(path):
            session = original(path)
            opened.append(session)
            self.assertTrue(launcher.lease_active(path, session.view.generation_id, session.session_id))
            return session

        def fork(name):
            args = commands().parse_args(["variant", "--work", "sample", "--variant", name, "--root", str(self.root),
                                         "--generation", str(self.gen), "--source", "wide", "--from-rev", str(self.rev),
                                         "--expected-rev", str(self.rev)])
            try:
                return args.run(args)["rev"]
            except ContractError as error:
                return error.code

        with patch.object(launcher, "acquire_generation", observe), ThreadPoolExecutor(2) as pool:
            self.assertEqual(set(pool.map(fork, ("other", "copy"))), {self.rev + 1, "cas-conflict"})
        self.assertEqual(len(opened), 2)
        self.assertTrue(all(session.lease is None for session in opened))
        self.assertEqual(len(self.store.load()[2]), 2)
        self.assertEqual(set(BUILTINS), set(DELIVERY))
        self.assertEqual(len(set(CORE + DELIVERY)), 17)

    def test_final_permission_and_lock(self):
        self.ready()
        self.accept_cover()
        self.repo.commit(["publicP"], b"preview")
        sync(self.gen, self.repo.sources("publicP"), apply=True)
        self.cli("adopt", "--apply", "--to", self.gen)
        self.cli("plan")
        self.cli("check", "--final", error="purpose-denied")
        self.runtime.unlink()
        self.cli("preview", error="missing-runtime")
        self.runtime.write_bytes(b"replaced")
        self.cli("preview", error="runtime-mismatch")
