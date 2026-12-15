import json
import subprocess
import tempfile
from pathlib import Path

from contracts.work.model import encode
from core.ports.creation.runtime import ffmpeg
from .fixture import Managed


SHADOW = """
const host = document.createElement('div')
document.body.append(host)
const root = host.attachShadow({mode: 'closed'})
root.innerHTML = '<video></video>'
const video = root.firstChild
"""
DETACHED = """
const box = document.createElement('div')
box.innerHTML = '<video></video>'
const video = box.firstChild
"""
SEEK = """
video.addEventListener('seeked', () => {})
video.currentTime = 1
"""


# Seed both kinds of real video before installing the production guard. Otherwise
# rejection at innerHTML would make every downstream API test pass vacuously.
SEEDED = DETACHED + """
const frame = document.createElement('iframe')
document.body.append(frame)
const foreign = frame.contentWindow.document.createElement('video')
if (!(foreign instanceof frame.contentWindow.HTMLVideoElement) || foreign instanceof HTMLMediaElement)
  throw Error('expected a foreign video')
const template = document.createElement('template')
template.innerHTML = '<template><video></video></template>'
frame.remove()
// about:blank may lack WebCodecs. Exercise constructor locking even in that case.
if (!('VideoDecoder' in window)) window.VideoDecoder = class {}
window.samples = {video, foreign, template, frame, registry: customElements};
"""
PROBE = """
import {readFileSync} from 'node:fs'
import {guard} from './core/media/delivery/capture.mjs'
import {withBrowser} from './web/host/cdp.mjs'
const {seed, code, plan, actions} = JSON.parse(readFileSync(0, 'utf8'))
const results = await withBrowser(open => open(seed + guard + code, plan, {mode: 'final'}, async ({evaluate}) => {
  const results = []
  for (const action of actions) {
    results.push(await evaluate(`(() => {
      const {video, foreign, template, frame, registry} = samples
      const gl = document.querySelector('canvas').getContext('webgl2')
      try { ${action} } catch (error) { return error.message }
      return 'allowed'
    })()`))
  }
  return results
}))
console.log(JSON.stringify(results))
"""


FAIL_ON_FRAME_ONE = """
;window.addEventListener('hf-seek', ({detail}) => {
  if (detail.sync.n === 1) document.createElement('video')
})
"""


class Capture(Managed):
    def setUp(self):
        super().setUp()
        self.ready()
        self.plan = self.cli("plan")["formal"]["plan"]

    def rejected(self, action, frame=0, *, synchronous=True):
        # Run inside a real seek. Listener exceptions alone do not reject the host promise.
        code = self.code.decode() + """
        ;window.addEventListener('hf-seek', ({detail}) => {
          if (detail.sync.n !== %d) return
          try {
            %s
          } catch (error) {
            if (error.message === 'page media prohibited' && !window.__deliveryMediaClean()) return
          }
          if (%s) detail.waitUntil(Promise.reject(Error('missing synchronous rejection')))
        })
        """ % (frame, action, json.dumps(synchronous))
        out = Path(tempfile.mkdtemp(dir=self.base))
        proc = subprocess.run(["node", Path("core/media/delivery/capture.mjs")], env=self.env,
                              input=encode(dict(code=code, plan=self.plan, lock=self.lock, out=str(out))),
                              capture_output=True, timeout=60)
        self.assertNotEqual(proc.returncode, 0, action)
        self.assertIn("Error: page media prohibited", proc.stderr.decode(errors="replace"))
        self.assertEqual(sorted(out.glob("*.png")), [out / f"{n}.png" for n in range(frame)])

    def test_marker_capture_seeks_only_requested_frames(self):
        code = self.code.decode() + FAIL_ON_FRAME_ONE
        proc = subprocess.run(["node", Path("core/media/delivery/capture.mjs")], env=self.env,
                              input=encode(dict(code=code, plan=self.plan, lock=self.lock,
                                                frames=[7, 4, 0, 4, 6], out=str(self.base))),
                              capture_output=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode(errors="replace"))
        rows = json.loads(proc.stdout)["frames"]
        self.assertEqual([row["n"] for row in rows], [0, 4, 6, 7])
        self.assertTrue(all(len(row["sha256"]) == 64 and row["fonts"] for row in rows))
        self.assertEqual(list(self.base.glob("*.png")), [])

    def test_encoder_cleanup_after_page_failure(self):
        code = self.code.decode() + FAIL_ON_FRAME_ONE
        video = self.base / "failed.mp4"
        proc = subprocess.run(["node", Path("core/media/delivery/capture.mjs")], env=self.env,
                              input=encode(dict(code=code, plan=self.plan, lock=self.lock, ffmpeg=ffmpeg(),
                                                audioPath=str(self.wav), videoOut=str(video), master=self.master)),
                              capture_output=True, timeout=60)
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn(b"Error: page media prohibited", proc.stderr)
        self.assertFalse(video.exists())
        self.assertEqual(list(self.base.glob("*.png")), [])

    def test_media_apis(self):
        for action in (
            SHADOW + SEEK,
            "const video = document.createElement('video');" + SEEK,
            "document.createElementNS('http://www.w3.org/1999/xhtml', 'h:audio')",
            DETACHED + "video.currentTime = 1",
            "new Audio()",
            "new OfflineAudioContext(1, 44100, 44100)",
            "new webkitOfflineAudioContext(1, 44100, 44100)",
            "new AudioContext()",
            "new webkitAudioContext()",
        ):
            with self.subTest(action=action):
                self.rejected(action)

    def test_existing_media_apis_and_sources(self):
        actions = [
            "document.body.append(template)",
            "document.importNode(template, true)",
            "template.cloneNode(true)",
            "document.adoptNode(foreign)",
            "video.requestVideoFrameCallback(() => {})",
            "EventTarget.prototype.addEventListener.call(video, 'seeked', () => {})",
            "video.onseeked = () => {}",
            "video.setAttribute('src', '')",
            "video.captureStream()",
            "video.currentTime = 1",
            "video.play()",
            "Element.prototype.setAttributeNS.call(foreign, null, 'src', '')",
            "EventTarget.prototype.addEventListener.call(foreign, 'seeked', () => {})",
        ]
        for sample in ("video", "foreign"):
            for draw in (
                "gl.texImage2D(0, 0, 0, 0, 0, video)",
                "gl.texSubImage2D(0, 0, 0, 0, 0, 0, video)",
                "gl.texImage3D(0, 0, 0, 1, 1, 1, 0, 0, 0, video)",
                "gl.texSubImage3D(0, 0, 0, 0, 0, 1, 1, 1, 0, 0, video)",
                "document.createElement('canvas').getContext('2d').drawImage(video, 0, 0)",
                "document.createElement('canvas').getContext('2d').createPattern(video, 'repeat')",
                "new OffscreenCanvas(1, 1).getContext('2d').drawImage(video, 0, 0)",
                "new OffscreenCanvas(1, 1).getContext('2d').createPattern(video, 'repeat')",
                "createImageBitmap(video)",
            ):
                actions.append(draw.replace("video", sample))
        self.check_probes(actions)

    def check_probes(self, actions, expected="page media prohibited"):
        proc = subprocess.run(["node", "--input-type=module", "-e", PROBE], env=self.env,
                              input=encode(dict(seed=SEEDED, code=self.code.decode(), plan=self.plan, actions=actions)),
                              capture_output=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode(errors="replace"))
        results = json.loads(proc.stdout)
        self.assertEqual(len(results), len(actions))
        for action, result in zip(actions, results):
            with self.subTest(action=action):
                self.assertEqual(result, expected)

    def test_subdocument_guards(self):
        # Test each boundary independently so an earlier denial cannot mask a missing hook.
        self.check_probes([
            "void window.customElements",
            "registry.define('x-f', class extends HTMLIFrameElement {}, {extends: 'iframe'})",
            "registry.upgrade(frame)",
            "document.createElement('div').attachInternals()",
            """document.createElement('div').setHTMLUnsafe('<template ShAdOwRoOtMoDe="closed"></template>')""",
            """Document.parseHTMLUnsafe('<div><template shadowrootmode="open"></template></div>')""",
            """Document.parseHTMLUnsafe('<div><template shadowroot="closed"></template></div>')""",
            "frame.srcdoc = '<p>test</p>'",
            "frame.src = 'about:blank'",
            "void frame.contentWindow",
            "new Worker('')",
            "new VideoDecoder()",
            "new MediaSource()",
            """const root = document.createElement('div').attachShadow({mode: 'closed'})
               const range = document.createRange()
               range.selectNodeContents(root)
               range.insertNode(frame)""",
            """const range = document.createRange()
               range.selectNodeContents(document.createElement('div'))
               range.surroundContents(frame)""",
            """const root = document.createElement('div').attachShadow({mode: 'open'})
               const child = document.createElement('span')
               root.append(child)
               child.insertAdjacentElement('afterend', frame)""",
            """Object.defineProperties(foreign, {
                 [Symbol.toStringTag]: {value: 'HTMLElement'}, localName: {value: 'div'}, nodeName: {value: 'DIV'}
               })
               EventTarget.prototype.addEventListener.call(foreign, 'seeked', () => {})""",
        ])

    def test_allowed_document_primitives(self):
        self.check_probes(["""
            const doc = document.implementation.createHTMLDocument('test')
            const div = doc.createElement('div')
            doc.body.append(div)
            div.innerHTML = '<span>ordinary shadowroot text</span>'
            const root = div.attachShadow({mode: 'closed'})
            const range = doc.createRange()
            range.selectNodeContents(root)
            range.insertNode(doc.createElementNS('http://www.w3.org/2000/svg', 'svg'))
            range.surroundContents(doc.createElement('span'))
            div.insertAdjacentElement('afterend', doc.createElement('p'))
            URL.revokeObjectURL(URL.createObjectURL(new Blob(['ok'])))
            if (!window.__deliveryMediaClean() || !root.querySelector('span svg') || !div.nextSibling)
              throw Error('ordinary document operation failed')
        """], expected="allowed")

    def test_temporary_realms(self):
        self.rejected("""
            const box = document.createElement('div')
            document.body.append(box)
            box.innerHTML = '<iframe></iframe>'
            const other = box.firstChild.contentWindow
            box.remove()
            other.document.createElement('video')
        """)
        self.rejected("window.open('about:blank').OfflineAudioContext")

    def test_seek_insertion_removed_at_confirm(self):
        self.rejected("""
            const box = document.createElement('div')
            document.body.append(box)
            const confirm = bridge.confirm
            bridge.confirm = sync => { box.remove(); return confirm(sync) }
            box.innerHTML = '<video style="position:fixed;inset:0;background:red"></video>'
        """, synchronous=False)

    def test_caught_violation_during_confirm(self):
        self.rejected("""
            const confirm = bridge.confirm
            bridge.confirm = sync => {
              try { document.createElement('audio') } catch (error) {
                if (error.message !== 'page media prohibited') throw error
              }
              return confirm(sync)
            }
        """, synchronous=False)

    def test_detached_parsing(self):
        for action in (
            DETACHED,
            "document.createElement('template').innerHTML = '<template><audio></audio></template>'",
            "new DOMParser().parseFromString('<video></video>', 'text/html')",
            "document.createRange().createContextualFragment('<iframe></iframe>')",
            "Document.parseHTMLUnsafe('<object></object>')",
            "document.createElement('div').setHTMLUnsafe('<embed>')",
            "document.createElementNS('urn:test', 'x:FrAmE')",
            "document.createElement('canvas').captureStream()",
            "new MediaStream()",
            "new VideoFrame()",
            "void window.frames",
        ):
            with self.subTest(action=action):
                self.rejected(action)

    def test_cached_intrinsics(self):
        self.rejected("""
            Reflect.apply = () => undefined
            Object.getOwnPropertyDescriptor = () => undefined
            Object.prototype.toString = () => ''
            RegExp.prototype.test = () => false
            RegExp.prototype.exec = () => null
            document.createElement('div').innerHTML = '<x:ViDeO></x:ViDeO>'
        """)

    def test_parsed_nodes_without_api_calls(self):
        for action in (
            "document.body.insertAdjacentHTML('beforeend', '<video></video>')",
            "document.body.insertAdjacentHTML('beforeend', '<iframe></iframe>')",
            "document.body.insertAdjacentHTML('beforeend', '<template><template><audio></audio></template></template>')",
            SHADOW,
        ):
            with self.subTest(action=action):
                self.rejected(action, frame=1)
