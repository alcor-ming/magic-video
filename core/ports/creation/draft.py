import json
import sys

from contracts.generation.canonical import strict_json
from core.domain.timeline.compiler import compile_show


if __name__ == "__main__":
    request = strict_json(sys.stdin.read())
    try:
        plan, _ = compile_show(request["show"], request["alignment"], request["audioId"])
    except ValueError as error:
        sys.exit(str(error))
    print(json.dumps(plan, default=dict))
