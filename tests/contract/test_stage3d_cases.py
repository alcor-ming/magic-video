from importlib import import_module
import unittest

from contracts.generation.canonical import ContractError
from core.domain.work.plan import bind_paper, check_bindings
from tests.contract.test_karaoke import INTEGER, compile_lines, cue

inputs = import_module("core.media.import.inputs")


CLEAN_STAGE3D_MODULE = b"""
export function mount({ THREE, group, paints, createTimeline, createPaperStrip, createPushpin, createDeskSurface, config }) {
  const desk = createDeskSurface({ style: 'cutting-mat', width: 10, depth: 8 })
  group.add(desk.mesh)
  const boxGeo = new THREE.BoxGeometry(0.45, 0.45, 0.45)
  const cube = new THREE.Mesh(boxGeo, paints.ink(config?.accent ?? '#e56f49', 'PAGE'))
  cube.castShadow = true
  cube.receiveShadow = true
  cube.position.set(0, 0.35, 0)
  group.add(cube)
  const anim = { ry: 0, y: 0.35 }
  const motion = createTimeline(tl => {
    tl.to(anim, { ry: Math.PI * 0.75, y: 0.62, duration: 0.8, ease: 'back.out(1.6)' }, 0.1)
  })
  return {
    seek(frame) {
      motion.seekFrame(frame)
      cube.rotation.y = anim.ry
      cube.position.y = anim.y
      return {
        view: { eye: [1.5, 1.4, 3.1], aim: [0, 0.45, 0], fovY: 34 },
        transforms: [{ id: 'cube', y: Number(anim.y.toFixed(3)), ry: Number(anim.ry.toFixed(3)) }],
        callouts: [{ id: 'c-cube', label: 'CUSTOM 3D', detail: 'GSAP Spring', world: [0, anim.y + 0.22, 0], color: '#ffca54' }],
      }
    },
    dispose() {
      boxGeo.dispose()
    },
  }
}
"""


def sample_stage3d_pages():
    return {
        "board": {
            "type": "papercraft-board",
            "board": "chalkboard",
            "lighting": "dusk",
            "title": "Pinboard Engine",
            "subtitle": "Physical thickness & shadows",
            "cameraFollow": True,
            "strips": [
                {"id": "s1", "text": "Step 01", "subtext": "Cardboard edge", "badge": "01",
                 "at": [-0.88, 0.24], "size": [0.92, 0.40], "thickness": 0.018, "tiltDeg": -2.5, "pinColor": "#c94032"},
                {"id": "s2", "text": "Step 02", "subtext": "Slap-stick bounce", "badge": "02",
                 "at": [0.82, -0.14], "size": [0.92, 0.40], "thickness": 0.018, "tiltDeg": 3.0, "pinColor": "#1b6f6a",
                 "enterFrame": 12},
            ],
            "links": [{"from": "s1", "to": "s2", "style": "chalk", "color": "#ffca54"}],
            "events": [
                {"action": "insert", "target": "s2", "frame": 12, "duration": 14},
                {"action": "focus", "target": "s2", "frame": 26, "duration": 10, "zoom": 1.3},
            ],
        },
        "notebook": {
            "type": "papercraft-notebook",
            "lighting": "day",
            "desk": "cutting-mat",
            "title": "Craft Journal",
            "spreads": [
                {
                    "id": "sp1",
                    "left": {"heading": "Curved Leaf", "tag": "PAGE 1", "bullets": ["Arch bend", "Soft shadow"]},
                    "right": {"heading": "Pop-Up Fold", "bullets": ["V-fold prism", "Highlighter", "Rubber stamp"], "diagram": "bars"},
                    "popup": {"kind": "origami-prism", "label": "PRISM", "color": "#e56f49", "accent": "#1f6f6b", "height": 0.42},
                    "highlights": [{"id": "hl1", "side": "right", "lineIndex": 1, "color": "#ffe047"}],
                    "stamps": [{"id": "st1", "side": "right", "text": "VERIFIED", "subtext": "OFFLINE", "at": [0.62, 0.78], "color": "#b8322a"}],
                },
                {
                    "id": "sp2",
                    "left": {"heading": "Turned Page", "tag": "PAGE 2", "bullets": ["Front & back UVs"]},
                    "right": {"heading": "Arch Bridge", "bullets": ["Pop-up unfold"], "diagram": "flow"},
                    "popup": {"kind": "arch-bridge", "height": 0.36},
                },
            ],
            "events": [
                {"action": "highlight", "target": "hl1", "frame": 6, "duration": 12},
                {"action": "impact", "target": "st1", "frame": 18, "duration": 14},
                {"action": "flip", "target": "sp2", "frame": 34, "duration": 18},
            ],
        },
        "exploded": {
            "type": "diorama-3d",
            "lighting": "dusk",
            "desk": "cutting-mat",
            "title": "Exploded Assembly",
            "subtitle": "3D spatial leader callouts",
            "camera": [
                {"frame": 0, "eye": [1.8, 1.55, 3.6], "aim": [0, 0.55, 0], "fovY": 34},
                {"frame": 45, "eye": [-1.2, 1.45, 3.4], "aim": [0, 0.62, 0], "fovY": 32},
            ],
            "nodes": [
                {
                    "id": "lamp",
                    "prop": "lanternAssembly",
                    "at": [0, 0, 0],
                    "explode": {
                        "distance": 0.72,
                        "parts": [
                            {"id": "cap", "offset": [0, 0.82, 0], "label": "Top Cap"},
                            {"id": "core", "offset": [0, 0.25, 0], "label": "Light Core"},
                            {"id": "ribs", "offset": [0.58, 0.22, 0.24], "label": "Paper Ribs"},
                        ],
                    },
                    "keys": [
                        {"frame": 0, "yaw": -12, "explode": 0},
                        {"frame": 20, "yaw": 18, "explode": 1, "highlight": 0.4},
                    ],
                }
            ],
            "callouts": [
                {"id": "c-cap", "nodeId": "lamp", "partId": "cap", "label": "Top Cap", "detail": "Folded shade", "side": "right", "color": "#ffca54"},
                {"id": "c-ribs", "nodeId": "lamp", "partId": "ribs", "label": "Paper Ribs", "detail": "6x cardboard", "side": "left", "color": "#80d9c3", "enterFrame": 12},
            ],
            "events": [
                {"action": "open", "target": "lamp", "frame": 8, "duration": 14, "amount": 0.25},
                {"action": "focus", "target": "c-ribs", "frame": 22, "duration": 10},
            ],
        },
        "custom3d": {
            "type": "custom-stage3d",
            "uri": "asset://work/case3d",
            "lighting": "dusk",
            "title": "Custom 3D Case",
            "props": ["lanternAssembly"],
            "assets": {"mesh": "asset://work/model", "card": "asset://work/card"},
            "config": {"accent": "#e56f49"},
            "events": [{"action": "custom", "target": "cube", "frame": 10, "duration": 12}],
        },
    }


class Stage3dCasesContract(unittest.TestCase):
    def test_all_stage3d_suites_and_custom_module_validate(self):
        pages = sample_stage3d_pages()
        spec = {
            "schema": "ShowResources/v1",
            "props": {
                "lanternAssembly": {"type": "paper-model", "shape": "exploded-lantern", "height": 1.1},
            },
            "pages": pages,
        }
        uris = inputs.resources(spec)
        self.assertEqual(set(uris), {
            "asset://work/case3d",
            "asset://work/model",
            "asset://work/card",
        })

    def test_direct_word_timerefs_and_beat_binding_propagate_on_audio_shift(self):
        show = INTEGER + """
beats:
  - {beatId: slap, action: insert, anchor: "@word:line.hit.start", duration: 10, screenIds: [section]}
"""
        line = dict(cue("line", 7300, "字", 500), words=[dict(id="hit", range=[0, 1])])
        plan, report = compile_lines(line, show=show)
        # @word:line.hit.start at 7300ms => frame 219 (localFrame = 9 on B-segment starting at 210)
        self.assertEqual(plan["beats"][0]["anchor"], 219)

        board = sample_stage3d_pages()["board"]
        board["strips"][1]["enterFrame"] = "@word:line.hit.start"
        board["events"] = [
            {"action": "insert", "target": "s2", "beatId": "slap"},
            {"action": "focus", "target": "s2", "frame": "@word:line.hit.start + 0.3s", "duration": 8},
        ]
        spec = {"schema": "ShowResources/v1", "pages": {"lantern-cutaway": board}}
        inputs.resources(spec)
        check_bindings(spec, plan)
        table = dict(audioId="test", sampleRate=1000, samples=12000, cues=[line])
        compiled = bind_paper(spec, plan, table, report=report)
        sched = compiled["stage3dSchedules"]["section"]
        self.assertEqual(sched["strips"]["s2"], 9)
        self.assertEqual(sched["events"], [9, 18])
        self.assertIn("$.pages.lantern-cutaway.events[1].frame", report["positions"])
        self.assertIn("line.hit.start", report["dependencies"])

        # Audio delayed by 0.3s shifts compiled local frames identically (+9 frames at 30fps)
        shifted_line = dict(cue("line", 7600, "字", 500), words=[dict(id="hit", range=[0, 1])])
        plan2, report2 = compile_lines(shifted_line, show=show)
        table2 = dict(audioId="test", sampleRate=1000, samples=12000, cues=[shifted_line])
        compiled2 = bind_paper(spec, plan2, table2, report=report2)
        self.assertEqual(compiled2["stage3dSchedules"]["section"]["strips"]["s2"], 18)
        self.assertEqual(compiled2["stage3dSchedules"]["section"]["events"], [18, 27])

    def test_rational_30000_1001_timeref_quantization(self):
        show = INTEGER.replace("fps: 30", "fps: 30000/1001")
        line = dict(cue("line", 7500, "字", 400), words=[dict(id="hit", range=[0, 1])])
        plan, report = compile_lines(line, show=show)
        nb = sample_stage3d_pages()["notebook"]
        nb["events"] = [{"action": "highlight", "target": "hl1", "frame": "@word:line.hit.start", "duration": 8}]
        spec = {"schema": "ShowResources/v1", "pages": {"lantern-cutaway": nb}}
        inputs.resources(spec)
        check_bindings(spec, plan)
        table = dict(audioId="test", sampleRate=1000, samples=12000, cues=[line])
        compiled = bind_paper(spec, plan, table, report=report)
        # 7.5s * 30000 / 1001 = 224.775... => ceil = 225 => local = 225 - 210 = 15
        self.assertEqual(compiled["stage3dSchedules"]["section"]["events"], [15])

    def test_reject_invalid_stage3d_pages_and_module_security_violations(self):
        pages = sample_stage3d_pages()
        props = {"lanternAssembly": {"type": "paper-model", "shape": "exploded-lantern", "height": 1.1}}
        bad_pages = [
            {**pages["board"], "strips": []},
            {**pages["board"], "board": "glass"},
            {**pages["board"], "strips": [{**pages["board"]["strips"][0], "thickness": 0.2}]},
            {**pages["board"], "links": [{"from": "s1", "to": "ghost"}]},
            {**pages["board"], "events": [{"action": "focus", "target": "ghost", "frame": 2}]},
            {**pages["notebook"], "spreads": []},
            {**pages["notebook"], "spreads": [{**pages["notebook"]["spreads"][0], "popup": {"kind": "unknown"}}]},
            {**pages["notebook"], "events": [{"action": "highlight", "target": "missing", "frame": 2}]},
            {**pages["exploded"], "desk": "marble"},
            {**pages["exploded"], "callouts": [{"id": "c1", "nodeId": "missing", "label": "X"}]},
            {**pages["exploded"], "callouts": [{"id": "c1", "nodeId": "lamp", "partId": "missing", "label": "X"}]},
            {**pages["custom3d"], "uri": "https://evil.example/case3d.mjs"},
            {**pages["custom3d"], "props": ["missingProp"]},
        ]
        for bad in bad_pages:
            with self.subTest(bad=bad), self.assertRaises(ContractError):
                inputs.resources({"schema": "ShowResources/v1", "props": props, "pages": {"bad": bad}})

        # Stage3D offline module admission guard
        self.assertIn("mount", inputs.inspect_stage3d_module("ok.mjs", CLEAN_STAGE3D_MODULE))
        forbidden_samples = [
            b"export function mount({THREE}){ new THREE.WebGLRenderer(); return {seek(){}} }",
            b"export function mount(){ const c = new OffscreenCanvas(10,10); return {seek(){}} }",
            b"export function mount(){ const d = document.body; return {seek(){}} }",
            b"export function mount(){ const w = window.innerWidth; return {seek(){}} }",
            b"export function mount(){ fetch('https://x.test'); return {seek(){}} }",
            b"export function mount(){ requestAnimationFrame(()=>{}); return {seek(){}} }",
            b"export function mount(){ Math.random(); return {seek(){}} }",
            b"import * as THREE from 'three'; export function mount(){ return {seek(){}} }",
            b"export const nope = 1;",
        ]
        for bad_mod in forbidden_samples:
            with self.subTest(bad_mod=bad_mod), self.assertRaises(ContractError):
                inputs.inspect_stage3d_module("bad.mjs", bad_mod)

    def test_unknown_beat_id_in_stage3d_plan_raises_contract_error_not_key_error(self):
        line = dict(cue("line", 7300, "字", 500), words=[dict(id="hit", range=[0, 1])])
        plan, _ = compile_lines(line, show=INTEGER)
        table = dict(audioId="test", sampleRate=1000, samples=12000, cues=[line])

        board_ev = sample_stage3d_pages()["board"]
        board_ev["events"] = [{"action": "focus", "target": "s1", "beatId": "missingBeat"}]
        with self.assertRaises(ContractError) as ev_err:
            bind_paper({"schema": "ShowResources/v1", "pages": {"lantern-cutaway": board_ev}}, plan, table)
        self.assertEqual(ev_err.exception.code, "invalid-resources")

        board_strip = sample_stage3d_pages()["board"]
        board_strip["strips"][1].pop("enterFrame", None)
        board_strip["strips"][1]["enterBeatId"] = "missingBeat"
        board_strip["events"] = []
        with self.assertRaises(ContractError) as strip_err:
            bind_paper({"schema": "ShowResources/v1", "pages": {"lantern-cutaway": board_strip}}, plan, table)
        self.assertEqual(strip_err.exception.code, "invalid-resources")
