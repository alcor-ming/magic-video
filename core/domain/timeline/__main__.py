import argparse
import json
from pathlib import Path

from .compiler import compile_show


parser = argparse.ArgumentParser()
parser.add_argument("show", type=Path)
parser.add_argument("alignment", type=Path)
parser.add_argument("audio_id")
parser.add_argument("--report", action="store_true")
args = parser.parse_args()
plan, report = compile_show(args.show.read_text(encoding="utf-8"), args.alignment.read_text(encoding="utf-8"),
                            args.audio_id)
print(json.dumps(report if args.report else plan, default=dict, ensure_ascii=False, sort_keys=True))
