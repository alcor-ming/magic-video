import os
import re
from types import MappingProxyType

from contracts.generation.canonical import ContractError, is_digest, require, strict_json
from contracts.provider.protocol import CAPABILITIES, Request, describe, validate_slots
from contracts.work.model import digest, encode
from core.store.works.files import child, directory, read, replace
from core.store.works.store import exclusive
from .local import OfflineTest
from .verify import verify

LOCAL = {"offline-test": OfflineTest}


def binding(item, capability):
    target, names, _ = CAPABILITIES[capability]
    require(all(k in item["inputs"] for k in names), "missing-input")
    pin = item["pin"]
    return dict(work=pin["work_id"], variant=pin["variant_id"], target=target,
                inputs={k: item["inputs"][k] for k in names},
                rules=pin["rules_digest"], runtime=pin["runtime_id"])


class Candidates:
    def __init__(self, store):
        self.root = directory(child(store.path, "candidates", create=True))
        self.guard = child(self.root, "requests.lock")

    def get(self, key):
        require(is_digest(key), "invalid-candidate")
        data = read(child(self.root, key))
        require(digest(data) == key, "digest-mismatch", key)
        return data

    def put(self, data):
        key = digest(data)
        path = child(self.root, key)
        if os.path.lexists(path):
            self.get(key)
        else:
            replace(path, data)
            path.chmod(0o444)
        return key

    def stage(self, spec, outputs):
        hashes = {name: self.put(data) for name, data in outputs.items()}
        row = dict(schema="Candidate/v1", outputs=hashes, **spec)
        return dict(candidate=self.put(encode(row)), **row)

    def load(self, key, item, target):
        row = strict_json(self.get(key))
        cap = row["capability"]
        require(row["schema"] == "Candidate/v1" and CAPABILITIES[cap][0] == target, "target-mismatch")
        require(row["snapshot"] == digest(encode(binding(item, cap))), "stale-candidate")
        files = {name: self.get(value) for name, value in row["outputs"].items()}
        return row, files, verify(cap, files, item.get("master"))


def generate(store, item, provider, capability, key, *, cancel=False):
    require(provider in LOCAL, "denied")
    service = LOCAL[provider]()
    description = service.describe()
    require(capability in CAPABILITIES and description.get("schema") == "Provider/v1"
            and capability in description["capabilities"], "capability-mismatch")
    contract = description["capabilities"][capability]
    slots = tuple(contract["outputs"])
    validate_slots(capability, slots)
    require(contract == dict(describe([capability])["capabilities"][capability], outputs=list(slots)),
            "capability-mismatch")
    require(isinstance(key, str) and re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", key), "invalid-key")
    bound = binding(item, capability)
    spec = dict(provider=provider, capability=capability, idempotencyKey=key,
                snapshot=digest(encode(bound)))
    data = {k: store.get(v) for k, v in bound["inputs"].items()}
    request = Request(capability, key, spec["snapshot"], MappingProxyType(data), slots)
    candidates = Candidates(store)
    record = child(candidates.root, "request-" + digest(key.encode()))
    with exclusive(candidates.guard):
        previous = strict_json(read(record)) if os.path.lexists(record) else None
        if previous:
            require(previous["spec"] == spec, "idempotency-conflict")
            if previous["status"] == "completed":
                result = previous["result"]
                candidates.load(result["candidate"], item, bound["target"])
                return result
            if not cancel or previous["status"] != "unknown-billing":
                raise ContractError(previous["status"])
        # Persist uncertainty before the first potentially billable instruction.
        replace(record, encode(dict(spec=spec, status="cancel" if cancel else "unknown-billing")))
        if cancel:
            return dict(cancelled=True)
    try:
        response = service.execute(request)
        require(isinstance(response, dict), "output-slot")
        outputs = dict(response)
        require(set(outputs) == set(slots), "output-slot")
        verify(capability, outputs, item.get("master"))
    except ContractError as exc:
        if exc.code in ("denied", "cancel"):
            with exclusive(candidates.guard):
                replace(record, encode(dict(spec=spec, status=exc.code)))
        raise
    except Exception as exc:
        raise ContractError("unknown-billing") from exc
    with exclusive(candidates.guard):
        require(strict_json(read(record))["status"] != "cancel", "late-result")
        result = candidates.stage(spec, outputs)
        replace(record, encode(dict(spec=spec, status="completed", result=result)))
        return result
