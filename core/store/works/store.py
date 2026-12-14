import os
from contextlib import contextmanager

from contracts.generation.canonical import ContractError, is_digest, require, strict_json
from contracts.work.model import digest, encode, handle
from core.store.catalog.files import regular
from .files import (MEDIA_LIMIT, child, copy_file, directory, publish, read, read_index,
                    replace, staged, staged_writer, stream_digest)


@contextmanager
def exclusive(path):
    if os.path.lexists(path):
        regular(path.lstat(), False)
    fd = os.open(path, os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
    try:
        regular(os.fstat(fd), False)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(fd, msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


class WorkStore:
    def __init__(self, root, work, *, create=False):
        self.work = handle(work)
        self.path = child(directory(root), self.work, create=create)
        directory(self.path)
        self.objects = child(self.path, "objects", create=create)
        directory(self.objects)

    def index(self):
        data = strict_json(read_index(child(self.path, "work.json")))
        require(data.keys() == {"schema", "work", "rev", "history"} and data["schema"] == "Work/v1"
                and data["work"] == self.work and type(data["rev"]) is int
                and isinstance(data["history"], list) and len(data["history"]) == data["rev"] > 0
                and all(map(is_digest, data["history"])), "invalid-index")
        return data

    def get(self, key):
        require(is_digest(key), "invalid-object")
        data = read(child(self.objects, key))
        require(digest(data) == key, "digest-mismatch", key)
        return data

    def put(self, data):
        key = digest(data)
        path = child(directory(self.objects), key)
        if not os.path.lexists(path):
            with staged(path, data) as temp:
                with exclusive(child(self.path, "writer.lock")):
                    if not os.path.lexists(path):
                        publish(temp, path)
                        return key
        self.get(key)
        return key

    def put_file(self, src_path):
        key, size = stream_digest(src_path)
        path = child(directory(self.objects), key)
        if not os.path.lexists(path):
            def write(stream):
                require(stream_digest(src_path, size, stream) == (key, size), "changed-file")

            with staged_writer(path, write) as temp:
                with exclusive(child(self.path, "writer.lock")):
                    if not os.path.lexists(path):
                        publish(temp, path)
                        return key
        self.verify_object(key)
        return key

    def verify_object(self, key, limit=MEDIA_LIMIT):
        require(is_digest(key), "invalid-object")
        path = child(self.objects, key)
        actual, size = stream_digest(path, limit)
        require(actual == key, "digest-mismatch", key)
        return path, size

    def export_object(self, key, dest_path, *, seal_dest=False):
        path, _ = self.verify_object(key)
        copy_file(path, dest_path, seal_dest=seal_dest)

    def load(self, rev=None):
        index = self.index()
        if rev is None:
            rev = index["rev"]
        require(type(rev) is int and 1 <= rev <= index["rev"], "unknown-revision")
        key = index["history"][rev - 1]
        payload = strict_json(self.get(key))
        require(payload["work"] == self.work and payload["rev"] == rev and
                payload["schema"] == "WorkRevision/v1", "invalid-revision")
        return rev, key, payload["variants"]

    def commit(self, expected_rev, variants, *, candidate=None):
        require(type(expected_rev) is int and expected_rev >= 0, "invalid-revision")
        rev = expected_rev + 1
        key = self.put(encode(dict(schema="WorkRevision/v1", work=self.work, rev=rev, variants=variants)))
        with exclusive(child(self.path, "writer.lock")):
            index = child(self.path, "work.json")
            history = self.index()["history"] if os.path.lexists(index) else []
            if len(history) == expected_rev:
                replace(index, encode(dict(schema="Work/v1", work=self.work, rev=rev, history=history + [key])))
                return dict(rev=rev, snapshot=key)
            if candidate is not None:
                data = encode(dict(expected_rev=expected_rev, result=candidate))
                replace(child(child(self.path, "candidates", create=True), digest(data)), data)
        raise ContractError("cas-conflict")
