import argparse
import json

from contracts.generation.canonical import ContractError, plain
from .compiler import compile_rules, load_layer


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--rules", action="store_true", required=True)
    parser.add_argument("--explain")
    for layer in ("card", "personal", "work"):
        parser.add_argument("--" + layer)
    args = parser.parse_args()
    try:
        rules = compile_rules(**{layer: load_layer(path) for layer, path in vars(args).items()
                                 if layer in ("card", "personal", "work") and path})
        print(json.dumps(plain(rules if args.explain is None else rules.explain(args.explain)),
                         ensure_ascii=False, sort_keys=True))
    except ContractError as error:
        parser.error(str(error))
    except OSError:
        parser.error("unreadable-layer")


if __name__ == "__main__":
    main()
