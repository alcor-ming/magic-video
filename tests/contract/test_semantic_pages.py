from importlib import import_module
import unittest

from contracts.generation.canonical import ContractError
from core.domain.work.plan import check_bindings
from tests.contract.test_director import PLAIN, compile_pair

resources = import_module("core.media.import.inputs").resources
validate_overrides = import_module("core.media.import.layout_overrides").validate_layout_overrides


def semantic_pages():
    return {
        "flow": {
            "type": "mechanism-flow",
            "title": "Pipeline",
            "subtitle": "Three offline stages",
            "badge": "FLOW",
            "theme": "editorial",
            "steps": [
                {"id": "ingest", "label": "Ingest", "detail": "Verify bytes", "icon": "input", "metric": "0ms"},
                {"id": "eval", "label": "Evaluate", "detail": "Quantize frames", "icon": "process", "color": "#155e63"},
                {"id": "render", "label": "Render", "detail": "Seek GSAP", "icon": "output", "tag": "DOM"},
            ],
            "links": [{"from": "ingest", "to": "eval", "label": "Plan"}, {"from": "eval", "to": "render"}],
            "events": [{"action": "focus", "target": "eval", "frame": 10, "duration": 6}],
        },
        "matrix": {
            "type": "compare-matrix",
            "title": "Architecture Compare",
            "winner": "dom",
            "theme": "studio-dark",
            "columns": [
                {"id": "canvas", "label": "Canvas", "tag": "Legacy"},
                {"id": "dom", "label": "DOM GSAP", "tag": "vNext", "accent": "#3bc1a8", "highlight": True},
            ],
            "rows": [
                {"id": "text", "label": "Typography", "cells": ["Raster", {"text": "Subpixel DOM", "status": "good"}]},
                {"id": "tweak", "label": "Live Tweak", "cells": [{"text": "Manual", "status": "warn"}, {"text": "Click Node", "status": "good"}]},
            ],
            "events": [{"action": "compare", "target": "tweak", "frame": 8}],
        },
        "chart": {
            "type": "data-chart",
            "title": "Frame Budget",
            "chartKind": "bar",
            "unit": "ms",
            "baseline": {"label": "Target", "value": 32},
            "callout": {"target": "dom", "label": "Fastest", "value": "9ms"},
            "series": [
                {"id": "legacy", "label": "Legacy", "value": 28},
                {"id": "dom", "label": "DOM", "value": 9, "highlight": True, "color": "#155e63"},
            ],
            "events": [{"action": "highlight", "target": "dom", "frame": 12}],
        },
        "anatomy": {
            "type": "anatomy-zoom",
            "title": "Layer Stack",
            "subject": {
                "title": "Host Main",
                "subtitle": "Single Canvas",
                "parts": [{"id": "page", "label": "DOM Page", "box": [0.1, 0.2, 0.8, 0.6]}],
            },
            "callouts": [
                {"id": "c1", "label": "Safe Zone", "detail": "CSS vars", "anchor": [0.25, 0.3], "side": "left", "partId": "page"},
                {"id": "c2", "label": "Shell", "detail": "Top layer", "anchor": [0.75, 0.7], "side": "right"},
            ],
            "events": [{"action": "zoom", "target": "c2", "frame": 14, "duration": 8}],
        },
        "timeline": {
            "type": "timeline-story",
            "title": "Release Milestones",
            "orientation": "stepped",
            "milestones": [
                {"id": "w1", "time": "W1", "label": "GSAP Core", "detail": "Paused timeline", "tag": "Done"},
                {"id": "w2", "time": "W2", "label": "7 Templates", "detail": "Real DOM B-side", "metric": "7x"},
            ],
            "events": [{"action": "advance", "target": "w2", "frame": 10}],
        },
        "diff": {
            "type": "artifact-diff",
            "title": "Layout Override Diff",
            "before": {"label": "Before", "tag": "v1", "lines": [{"id": "b1", "text": "x: 0, fontSize: 46", "kind": "removed"}]},
            "after": {"label": "After", "tag": "v2", "lines": [{"id": "a1", "text": "x: 24, fontSize: 54", "kind": "added"}]},
            "summary": "Shifted title right 24px",
            "events": [{"action": "diff", "target": "a1", "frame": 6}],
        },
        "save": {
            "type": "save-card",
            "channel": "dom",
            "badge": "SUMMARY",
            "title": "KEEP IT DETERMINISTIC",
            "subtitle": "Offline first",
            "points": ["Zero network", "Zero pixel diff", "Live DOM tweak"],
            "footer": "Magic Video vNext",
            "theme": "editorial",
            "accent": "#c04933",
            "events": [{"action": "highlight", "target": "point-1", "frame": 12}],
        },
    }


class SemanticPagesContract(unittest.TestCase):
    def test_all_seven_semantic_templates_and_custom_gsap_validate(self):
        pages = semantic_pages()
        pages["custom"] = {
            "type": "custom-gsap",
            "uri": "asset://work/custom-scene",
            "title": "Custom Scene",
            "assets": {"diagram": "asset://work/diagram"},
            "config": {"accent": "#155e63"},
            "events": [{"action": "custom", "target": "hero", "frame": 4, "duration": 6}],
        }
        spec = {
            "schema": "ShowResources/v1",
            "pages": pages,
            "layoutOverrides": "asset://work/layout-overrides",
        }
        uris = resources(spec)
        self.assertEqual(set(uris), {
            "asset://work/custom-scene",
            "asset://work/diagram",
            "asset://work/layout-overrides",
        })

    def test_beat_binding_with_semantic_actions(self):
        pages = semantic_pages()
        pages["flow"]["events"] = [{"action": "focus", "target": "eval", "beatId": "spot"}]
        spec = {"schema": "ShowResources/v1", "pages": {"lantern-cutaway": pages["flow"]}}
        show = PLAIN + "\nbeats:\n  - {beatId: spot, action: focus, anchor: 218, duration: 8, screenIds: [section]}\n"
        resources(spec)
        plan, _ = compile_pair(show)
        check_bindings(spec, plan)
        with self.assertRaises(ContractError):
            check_bindings(spec, compile_pair(show.replace("action: focus", "action: zoom"))[0])

    def test_reject_invalid_semantic_templates_and_overrides(self):
        pages = semantic_pages()
        bad_pages = [
            {**pages["flow"], "steps": []},
            {**pages["flow"], "links": [{"from": "ingest", "to": "missing"}]},
            {**pages["flow"], "events": [{"action": "focus", "target": "ghost", "frame": 2}]},
            {**pages["matrix"], "winner": "missing"},
            {**pages["matrix"], "rows": [{"id": "r1", "label": "Row", "cells": ["OnlyOne"]}]},
            {**pages["chart"], "chartKind": "pie"},
            {**pages["chart"], "callout": {"target": "missing", "label": "Bad"}},
            {**pages["anatomy"], "callouts": [{"id": "c1", "label": "Out", "anchor": [1.5, 0.2]}]},
            {**pages["timeline"], "milestones": []},
            {**pages["diff"], "before": {"label": "B", "lines": [{"text": "x", "kind": "unknown"}]}},
            {**pages["save"], "channel": "webgl"},
            {**pages["save"], "points": ["A", "B", "C", "D"]},
            {"type": "custom-gsap", "uri": "https://evil.example/scene.mjs"},
            {"type": "custom-gsap", "uri": "asset://work/scene", "assets": {"x": "https://evil.example/a.png"}},
        ]
        for bad in bad_pages:
            with self.subTest(bad=bad), self.assertRaises(ContractError):
                resources({"schema": "ShowResources/v1", "pages": {"bad": bad}})

        valid_lo = {"schema": "LayoutOverrides/v1", "pages": {"flow": {"title": {"x": 12, "y": -8, "fontSize": 52, "spacing": 14}}}}
        self.assertEqual(validate_overrides(valid_lo), valid_lo)
        for bad_lo in [
            {"schema": "Other/v1", "pages": {}},
            {"schema": "LayoutOverrides/v1", "pages": {"flow": {"title": {"x": 2000}}}},
            {"schema": "LayoutOverrides/v1", "pages": {"flow": {"title": {"fontSize": 4}}}},
            {"schema": "LayoutOverrides/v1", "pages": {"flow": {"title": {"spacing": -1}}}},
            {"schema": "LayoutOverrides/v1", "pages": {"flow": {"__proto__": {"x": 1}}}},
            {"schema": "LayoutOverrides/v1", "pages": {"flow": {"title": {"unknown": 1}}}},
        ]:
            with self.subTest(bad_lo=bad_lo), self.assertRaises(ContractError):
                validate_overrides(bad_lo)
