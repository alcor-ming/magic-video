import argparse
from pathlib import Path

from contracts.generation.canonical import ContractError, strict_json
from .gates import allowlist_gate, approval_gate, binary_gate, static_gate


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("root")
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--approvals", type=Path)
    parser.add_argument("--gate", choices=("allowlist", "static", "binary", "approval", "all"), default="all")
    parser.add_argument("--url", action="append", default=[])
    args = parser.parse_args()
    try:
        manifest = strict_json(args.manifest.read_text(encoding="utf-8"))
        entries = allowlist_gate(args.root, manifest)
        if args.gate in ("all", "static"):
            static_gate(entries, urls=args.url)
        if args.gate in ("all", "binary", "approval"):
            expanded = binary_gate(entries, urls=args.url)
            if args.gate in ("all", "approval"):
                approvals = strict_json(args.approvals.read_text(encoding="utf-8")) if args.approvals else []
                approval_gate(expanded, approvals)
    except ContractError as error:
        parser.error(error.code)
    except (OSError, UnicodeError):
        parser.error("unreadable-input")
    print("admission: PASS")


if __name__ == "__main__":
    main()
