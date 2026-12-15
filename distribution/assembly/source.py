"""Read allowlisted Git blobs or a portable, receipted component file."""
import base64
import os
import platform
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from contracts.activation import digest, encode, sha
from contracts.generation.canonical import named, require, strict_json
from core.store.catalog.files import register_path
from core.store.generations.store import checked, read, write
from distribution.admission.static import LFS, scan_text

TRACKS = ("R", "publicP", "privateP")
BUILDER = "magic-admin/v1"
COMMIT = re.compile("[a-f0-9]{40}")


def materialized(data):
    require(not data.lstrip().startswith(LFS), "lfs-pointer")
    return data


def git(root, *args, data=None):
    env = {key: os.environ[key] for key in ("PATH", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR", "HOME")
           if key in os.environ}
    env.update(GIT_OPTIONAL_LOCKS="0", GIT_NO_LAZY_FETCH="1", GIT_NO_REPLACE_OBJECTS="1",
               GIT_ALLOW_PROTOCOL="", GIT_TERMINAL_PROMPT="0", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
    run = subprocess.run(["git", "-c", "core.fsmonitor=false", "-C", root, *args],
                         env=env, input=data, capture_output=True)
    require(run.returncode == 0, "invalid-git-source")
    return run.stdout


def blobs(root, track, ref):
    require(not git(root, "rev-parse", "--show-prefix").strip(), "not-repository-root")
    require(not git(root, "status", "--porcelain=v1", "-z", "--untracked-files=all",
                    "--ignore-submodules=none"), "dirty-source")
    tag = ""
    if ref != "HEAD" and not COMMIT.fullmatch(ref):
        tag = ref.removeprefix("refs/tags/")
        git(root, "check-ref-format", "refs/tags/" + tag)
        ref = "refs/tags/" + tag
    commit = git(root, "rev-parse", "--verify", "--end-of-options", ref + "^{commit}").decode().strip()
    require(COMMIT.fullmatch(commit), "invalid-commit")
    prefix = "tracks/" + track + "/"
    tree = git(root, "ls-tree", "-rz", "-l", commit, "--", prefix)
    paths, names, total = {}, {}, 0
    for item in tree.split(b"\0")[:-1]:
        head, path = item.split(b"\t", 1)
        mode, kind, oid, size = head.split()
        require(mode in (b"100644", b"100755") and kind == b"blob", "invalid-source-entry")
        name = path.decode()[len(prefix):]
        register_path(name, names)
        require(name in ("manifest.json", "lock.json") or name.startswith("files/"), "unlisted-file")
        total += int(size)
        require(int(size) <= 64 << 20 and total <= 256 << 20 and len(names) <= 8192, "byte-budget")
        paths[name] = oid
    require({"manifest.json", "lock.json"} <= paths.keys(), "missing-track")
    raw = git(root, "cat-file", "--batch", data=b"".join(oid + b"\n" for oid in paths.values()))
    files, offset = {}, 0
    for name, oid in paths.items():
        end = raw.index(b"\n", offset)
        actual, kind, size = raw[offset:end].split()
        require(oid == actual and kind == b"blob", "invalid-blob")
        offset = end + int(size) + 2
        files[name] = materialized(raw[end + 1:offset - 1])
    return commit, tag, files


@dataclass
class Component:
    descriptor: dict
    files: dict

    @property
    def spec(self):
        return self.descriptor["manifest"]

    @property
    def pin(self):
        return self.descriptor["receipt"]["content"]

    def export(self, target):
        files = {k: base64.b64encode(v).decode() for k, v in self.files.items()}
        package = dict(descriptor=self.descriptor, files=files, receiptRef=digest(self.descriptor))
        write(Path(target), encode(package), False)


def validate(track, descriptor):
    require(track in TRACKS and isinstance(descriptor, dict)
            and set(descriptor) == {"manifest", "lock", "receipt"}
            and all(isinstance(item, dict) for item in descriptor.values()), "invalid-receipt")
    manifest, lock, receipt = (descriptor[k] for k in ("manifest", "lock", "receipt"))
    fields = {"pack", "records", "rules", "approvals", "provides" if track == "R" else "requires"}
    if track == "publicP":
        fields.add("sample")
    require(set(manifest) == fields
            and named(manifest["pack"]) and isinstance(manifest["rules"], dict)
            and isinstance(manifest["records"], list) and manifest["records"]
            and isinstance(manifest["approvals"], list) and lock, "invalid-track")
    require(receipt.keys() == {"track", "commit", "tag", "lock", "builder", "platform", "options", "content"}
            and receipt["track"] == track and COMMIT.fullmatch(receipt["commit"])
            and isinstance(receipt["tag"], str) and receipt["builder"] == BUILDER
            and named(receipt["platform"]) and receipt["options"] == {"offline": True}
            and receipt["lock"] == digest(lock) and receipt["content"] == digest(manifest), "invalid-receipt")
    names = {}
    for row in manifest["records"]:
        register_path(row["path"], names)
        require(row["domain"] == ("overlay" if track == "privateP" else "public")
                and row["pack_id"] == manifest["pack"], "invalid-track-domain")
    if track != "privateP":
        scan_text(encode(descriptor).decode(), ())


def verify_source(track, source, ref="HEAD"):
    require(track in TRACKS, "invalid-track")
    path = Path(source)
    if path.is_dir():
        checked(path, True)
        commit, tag, files = blobs(path, track, ref)
        spec = strict_json(files.pop("manifest.json"))
        lock = strict_json(files.pop("lock.json"))
        receipt = dict(track=track, commit=commit, tag=tag, lock=digest(lock), content=digest(spec),
                       builder=BUILDER, platform=sys.platform + "-" + platform.machine(), options={"offline": True})
        descriptor = dict(manifest=spec, lock=lock, receipt=receipt)
        files = {name[6:]: data for name, data in files.items()}
    else:
        require(ref == "HEAD", "unexpected-ref")
        raw = materialized(read(path, False))
        package = strict_json(raw)
        require(encode(package) == raw and set(package) == {"descriptor", "files", "receiptRef"}, "invalid-package")
        descriptor = package["descriptor"]
        require(package["receiptRef"] == digest(descriptor), "invalid-receipt")
        files = {name: materialized(base64.b64decode(data, validate=True))
                 for name, data in package["files"].items()}
    validate(track, descriptor)
    component = Component(descriptor, files)
    records = component.spec["records"]
    require(files.keys() == {row["path"] for row in records}, "file-set")
    for row in records:
        body = files[row["path"]]
        require(len(body) == row["size"] and sha(body) == row["sha256"], "digest-mismatch")
    return component
