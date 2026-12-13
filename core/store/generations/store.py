import errno
import os
import time
import uuid
from contextlib import contextmanager, suppress
from dataclasses import dataclass, field
from pathlib import Path

from contracts.activation import encode, identifier, pointer, sha, token
from contracts.generation.canonical import ContractError, require
from core.store.catalog.files import regular
from . import native

GUIDE = b"Use distribution.launcher.query_rules and explain_rule on the acquired generation.\n"
DIRECTORIES = ("managed", "managed/objects", "managed/objects/public", "managed/objects/overlay",
               "managed/generations", "managed/activations", "state", "state/leases", "state/attempts")
RETRY = (0.01, 0.025, 0.05, 0.1)


def new_id():
    return uuid.uuid4().hex


def elapsed(start):
    return (time.perf_counter() - start) * 1000


def error_code(exc):
    if isinstance(exc, ContractError):
        return exc.code
    if isinstance(exc, PermissionError):
        return "permission-denied"
    if getattr(exc, "errno", None) == errno.ENOSPC:
        return "disk-full"
    return "io-error" if isinstance(exc, OSError) else "invalid-input"


def exists(path):
    return os.path.lexists(path)


def checked(path, directory=False, sealed=False):
    info = path.lstat()
    regular(info, directory)
    if sealed and not (directory and os.name == "nt"):
        require(not info.st_mode & 0o222, "unsealed")
    return path


def read(path, sealed=True):
    checked(path, sealed=sealed)
    with native.shared(path) as stream:
        regular(os.fstat(stream.fileno()), False)
        return stream.read()


def write(path, data, sealed=True):
    with path.open("xb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    if sealed:
        native.seal(path)


def busy(exc):
    return getattr(exc, "winerror", None) in (32, 33) or exc.errno == errno.EBUSY


def read_current(path):
    for delay in (*RETRY, None):
        try:
            return read(path, False)
        except OSError as exc:
            if not busy(exc):
                raise
            if delay is None:
                raise ContractError("pointer-busy") from None
            time.sleep(delay)


@dataclass
class History:
    intents: dict = field(default_factory=dict)
    completed: list = field(default_factory=list)
    damaged: dict = field(default_factory=dict)
    max_seq: int = 0


class Store:
    def __init__(self, root, initialize=False):
        self.root = Path(root).absolute()
        self.managed = self.root / "managed"
        self.state = self.root / "state"
        self.current = self.managed / "current.json"
        self.operations = self.managed / "activations"
        self.lock = self.state / "activation.lock"
        self.installation = None
        if exists(self.root):
            checked(self.root, True)
        if not exists(self.managed):
            require(not any(exists(self.root / name) for name in ("AGENTS.md", "state")), "unmanaged-root")
            if not initialize:
                return
            self.root.mkdir(parents=True, exist_ok=True)
            for name in DIRECTORIES:
                (self.root / name).mkdir()
            write(self.root / "AGENTS.md", GUIDE)
            write(self.lock, b"", False)
            write(self.state / "install", new_id().encode())
            native.flush_dir(self.state)
            native.flush_dir(self.root)
        for name in DIRECTORIES:
            path = self.root / name
            require(exists(path), "unmanaged-root")
            checked(path, True)
            require(path.stat().st_dev == self.root.stat().st_dev, "different-volume")
        require(read(self.root / "AGENTS.md") == GUIDE, "unmanaged-root")
        checked(self.lock)
        self.installation = token(read(self.state / "install").decode("ascii"))

    @contextmanager
    def serial(self):
        with checked(self.lock).open("r+b") as stream, native.locked(stream):
            require(read(self.state / "install").decode() == self.installation, "install-conflict")
            yield

    def generation(self, gen):
        return self.managed / "generations" / identifier(gen)

    def object(self, domain, key):
        require(domain in ("public", "overlay"), "invalid-domain")
        return checked(self.managed / "objects" / domain, True) / identifier(key)

    def history(self):
        history = History()
        for path in self.operations.iterdir():
            operation = path.name
            try:
                token(operation)
                checked(path, True)
            except (ContractError, OSError) as exc:
                history.damaged[operation] = error_code(exc)
                continue
            # Either canonical copy reserves its sequence. Only a matching pair proves completion.
            for name in ("intent.json", "complete"):
                try:
                    row = pointer(read(path / name), self.installation)
                    require(row["operationId"] == operation, "intent-mismatch")
                    history.max_seq = max(history.max_seq, row["seq"])
                    if name == "intent.json":
                        history.intents[operation] = row
                    elif operation in history.intents:
                        require(history.intents[operation] == row, "invalid-tail")
                        history.completed.append(row)
                except (ContractError, OSError) as exc:
                    if name == "intent.json":
                        history.damaged[operation] = error_code(exc)
                    elif not isinstance(exc, FileNotFoundError):
                        history.damaged[operation] = "invalid-tail"
        history.completed.sort(key=lambda row: row["seq"], reverse=True)
        return history

    def selected(self):
        return self.select_from(self.history()) if self.installation else None

    def select_from(self, history, *, recover=False):
        if not exists(self.current):
            require(not history.intents and not history.damaged, "missing-pointer")
            return None
        row = pointer(read_current(self.current), self.installation)
        operation = row["operationId"]
        if operation in history.damaged:
            raise ContractError(history.damaged[operation])
        require(history.intents.get(operation) == row, "intent-mismatch")
        for entry in history.completed:
            if entry["seq"] < row["seq"]:
                break
            require(entry == row, "seq-regression")
        if recover and not exists(self.operations / operation / "complete"):
            self.complete(row)
            history.completed.insert(0, row)
            self.note("recovered", operation)
        return row

    def note(self, code, operation=None):
        try:
            write(checked(self.state / "attempts", True) / new_id(),
                  encode(dict(code=code, operationId=operation)))
        except (OSError, ContractError):
            pass  # A full volume can also prevent diagnostics.

    def complete(self, row):
        directory = checked(self.operations / token(row["operationId"]), True)
        tail = directory / "complete"
        if not exists(tail):
            write(tail, encode(row))
            native.flush_dir(directory)
        else:
            require(read(tail) == encode(row), "invalid-tail")

    def recover(self):
        with self.serial():
            return self.select_from(self.history(), recover=True)

    def repair_base(self, history):
        data = read_current(self.current) if exists(self.current) else None
        seq = history.max_seq
        if data is not None:
            with suppress(ContractError):
                seq = max(seq, pointer(data, self.installation)["seq"])
        require(seq, "no-history")
        return (self.installation, seq, sha(data) if data is not None else None)

    def switch(self, temp, previous, row, replace):
        for delay in (*RETRY, None):
            try:
                replace(temp, self.current, previous is None)
            except OSError as exc:
                try:
                    actual = read_current(self.current) if exists(self.current) else None
                except (OSError, ContractError):
                    raise ContractError("switch-unknown") from None
                if actual == encode(row):
                    return
                require(actual == previous, "switch-unknown")
                if not busy(exc):
                    raise
                require(delay is not None, "pointer-busy")
                time.sleep(delay)
            else:
                require(read_current(self.current) == encode(row), "switch-unknown")
                return

    def activate(self, expected, gen, reference, metrics, *, replace=native.replace,
                 repair=False, checkpoint=lambda step: None):
        operation = new_id()
        temp = self.managed / (operation + ".tmp")
        started = time.perf_counter()
        with self.serial():
            metrics["lock_wait"] = elapsed(started)
            history = self.history()
            if repair:
                require(self.repair_base(history) == expected, "activation-conflict")
                seq, old = expected[1], None
                previous = read_current(self.current) if exists(self.current) else None
            else:
                current = self.select_from(history)
                require(current == expected, "activation-conflict")
                seq, old = history.max_seq, current["currentGen"] if current else None
                previous = encode(current) if current else None
                if current:
                    self.complete(current)
            manifest = checked(self.generation(gen), True, True) / "manifest.json"
            require(sha(read(manifest)) == identifier(reference), "manifest-mismatch")
            row = dict(schema="current/v1", installId=self.installation, seq=seq + 1, currentGen=gen,
                       previousGen=old, operationId=operation, manifestRef=reference)
            directory = self.operations / operation
            try:
                write(temp, encode(row), False)
                directory.mkdir()
                intent = directory / "intent.json"
                try:
                    write(intent, encode(row))
                except (OSError, ContractError):
                    with suppress(OSError):
                        intent.unlink(missing_ok=True)
                        directory.rmdir()
                    raise
                native.flush_dir(directory)
                native.flush_dir(self.operations)
                native.flush_dir(self.managed)
                checkpoint("before-replace")
                start = time.perf_counter()
                self.switch(temp, previous, row, replace)
                metrics.update(replace=elapsed(start), switch=elapsed(started))
            finally:
                with suppress(FileNotFoundError):
                    temp.unlink()
            checkpoint("after-replace")
            native.flush_dir(self.managed)
            self.complete(row)
            return row
