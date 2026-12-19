import tempfile
import unittest
from pathlib import Path

from contracts.generation.canonical import ContractError
from distribution.admission.gates import admit
from distribution.admission.scene_module import inspect_scene_module
from tests.admission.test_admission_j7 import approve, record

CLEAN_SCENE = b"""
export function mount({ container, gsap, beats, safeZone, assets, fps }) {
  const ns = 'http://www.w3.org/2000/svg'
  const wrap = document.createElement('div')
  wrap.dataset.nodeId = 'hero'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 200 100')
  wrap.append(svg)
  container.append(wrap)
  const tl = gsap.timeline({ paused: true })
  tl.fromTo(wrap, { x: 0, opacity: 0.4 }, { x: 60, opacity: 1, duration: 1 }, 0)
  return {
    seek(frame) {
      const t = frame * fps.q / fps.p
      tl.totalTime(t, false)
      tl.render(t, false, true)
    },
    dispose() {
      tl.kill()
      container.replaceChildren()
    }
  }
}
"""


class SceneModuleAdmission(unittest.TestCase):
    def test_clean_scene_passes_inspector_and_four_gates(self):
        source = inspect_scene_module("scene.mjs", CLEAN_SCENE)
        self.assertIn("export function mount", source)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "scene.mjs"
            target.write_bytes(CLEAN_SCENE)
            item = record("scene.mjs", CLEAN_SCENE, domain="public", key="scene", kind="scene-module")
            entries = admit(root, [item], [approve("scene.mjs", CLEAN_SCENE)])
            self.assertEqual(entries["scene.mjs"].asset.kind, "scene-module")

    def test_rejects_network_media_traversal_imports_and_nondeterminism(self):
        cases = [
            ("external-url", b"export function mount(){ const u = 'https://evil.example/a.js'; return { seek(){} } }"),
            ("external-url", b"export function mount(){ const u = '\\u0068ttps://evil.example/a.js'; return { seek(){} } }"),
            ("network-path", b"export function mount(){ const u = '//corp-nas/vault/x.js'; return { seek(){} } }"),
            ("scene-module-network", b"export function mount(){ fetch('/api'); return { seek(){} } }"),
            ("scene-module-network", b"export function mount(){ new XMLHttpRequest(); return { seek(){} } }"),
            ("scene-module-network", b"export function mount(){ new WebSocket('local'); return { seek(){} } }"),
            ("scene-module-network", b"export function mount(){ new Worker('x'); return { seek(){} } }"),
            ("scene-module-media", b"export function mount({container}){ container.innerHTML='<video></video>'; return { seek(){} } }"),
            ("scene-module-media", b"export function mount({container}){ container.innerHTML='<audio></audio>'; return { seek(){} } }"),
            ("scene-module-media", b"export function mount({container}){ container.innerHTML='<iframe></iframe>'; return { seek(){} } }"),
            ("scene-module-media", b"export function mount(){ document.createElement('canvas'); return { seek(){} } }"),
            ("scene-module-media", b"export function mount(){ new Audio(); return { seek(){} } }"),
            ("scene-module-remote-css", b"export function mount(){ const c='@import \"a.css\";'; return { seek(){} } }"),
            ("scene-module-remote-font", b"export function mount(){ const c='@font-face{font-family:X}'; return { seek(){} } }"),
            ("scene-module-remote-font", b"export function mount(){ new FontFace('X', new Uint8Array()); return { seek(){} } }"),
            ("scene-module-external-url", b"export function mount(){ const c='background:url(a.png)'; return { seek(){} } }"),
            ("path-traversal", b"export function mount(){ const p = '../secret/data.json'; return { seek(){} } }"),
            ("path-traversal", b"export function mount(){ const p = '%2e%2e/secret'; return { seek(){} } }"),
            ("scene-module-import", b"import x from './other.mjs'\nexport function mount(){ return { seek(){} } }"),
            ("scene-module-import", b"export function mount(){ import('./other.mjs'); return { seek(){} } }"),
            ("scene-module-import", b"export function mount(){ require('fs'); return { seek(){} } }"),
            ("scene-module-eval", b"export function mount(){ eval('1'); return { seek(){} } }"),
            ("scene-module-eval", b"export function mount(){ new Function('return 1'); return { seek(){} } }"),
            ("scene-module-nondeterministic", b"export function mount(){ requestAnimationFrame(()=>{}); return { seek(){} } }"),
            ("scene-module-nondeterministic", b"export function mount(){ setInterval(()=>{}, 16); return { seek(){} } }"),
            ("scene-module-nondeterministic", b"export function mount(){ const x = Math.random(); return { seek(){} } }"),
            ("scene-module-nondeterministic", b"export function mount({gsap}){ gsap.ticker.wake(); return { seek(){} } }"),
            ("scene-module-entry", b"const helper = () => 42;"),
            ("lfs-pointer", b"version https://git-lfs.github.com/spec/v1\noid sha256:" + b"1" * 64 + b"\nsize 10\n"),
        ]
        for expected_code, payload in cases:
            with self.subTest(code=expected_code, payload=payload[:64]):
                with self.assertRaises(ContractError) as ctx:
                    inspect_scene_module("bad.mjs", payload)
                self.assertEqual(ctx.exception.code, expected_code)
