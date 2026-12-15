import json
import subprocess
import sys

from contracts.generation.canonical import ContractError, plain
from core.domain.timeline.source import CompileError
from .commands import commands


def main():
    try:
        args = commands().parse_args()
        result = args.run(args)
        if isinstance(result, int):
            return result
        reply = dict(ok=True, command=args.command, result=result)
    except ContractError as error:
        reply = dict(ok=False, code=error.code, field=error.rule_id, layer=error.layer)
    except CompileError as error:
        reply = dict(ok=False, code="compile-error", field=error.path, line=error.line, detail=str(error))
    except OSError as error:
        reply = dict(ok=False, code="io-error", detail=str(error))
    except subprocess.TimeoutExpired:
        reply = dict(ok=False, code="runtime-timeout")
    except (TypeError, ValueError, KeyError, AttributeError, ZeroDivisionError, OverflowError):
        reply = dict(ok=False, code="invalid-input")
    print(json.dumps(reply, default=plain, ensure_ascii=False, indent=None if "--json" in sys.argv else 2))
    return 0 if reply["ok"] else 2


sys.exit(main())
