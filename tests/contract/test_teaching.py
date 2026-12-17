from importlib import import_module
import unittest

from contracts.generation.canonical import ContractError
from core.domain.timeline.pages import bind_pages
from .test_karaoke import compile_lines, cue, INTEGER

media = import_module("core.media.import.inputs")


class Teaching(unittest.TestCase):
    def test_evidence_layout_bounds(self):
        base = dict(type="evidence-inset", uri="asset://work/camera")
        inset = [1040, 60, 790, 460]
        full = [0, 0, 1920, 1080]

        def validate(**fields):
            media.resources(dict(schema="ShowResources/v1", pages={"clip": dict(base, **fields)}))

        for fields in (dict(bounds=inset), dict(layout="inset", bounds=inset),
                       dict(layout="full"), dict(layout="full", bounds=full)):
            with self.subTest(valid=fields):
                validate(**fields)
        for fields in ({}, dict(layout="inset"), dict(bounds=full), dict(layout="inset", bounds=full),
                       dict(layout="full", bounds=inset), dict(layout="full", bounds=None),
                       dict(layout="full", bounds=[1, 0, 1920, 1080]),
                       dict(layout="full", bounds=[False, 0, 1920, 1080]),
                       dict(layout="full", bounds=[0, 0, 1920, 1079])):
            with self.subTest(invalid=fields), self.assertRaisesRegex(ContractError, "bounds"):
                validate(**fields)
        with self.assertRaisesRegex(ContractError, "layout"):
            validate(layout="stretch", bounds=full)

    def test_word_bound_camera_section_and_rewind(self):
        show = INTEGER+"""
beats:
  - {beatId: openBox, action: morph, anchor: "@word:line.hit.start", screenIds: [section]}
"""
        line = dict(cue("line", 7300, "字", 500), words=[dict(id="hit", range=[0, 1])])
        plan, _ = compile_lines(line, show=show)
        self.assertEqual(plan["beats"][0]["anchor"], 219)
        node = dict(id="box", prop="box", at=[0, 0, 0], keys=[
            dict(frame=0, yaw=0), dict(beatId="openBox", yaw=60, section=1)])
        camera = [dict(beatId="openBox", eye=[2, 2, 4], aim=[0, 0, 0], fovY=40)]
        lesson = dict(type="diorama-3d", nodes=[node], camera=camera)
        clip = dict(type="evidence-inset", uri="asset://work/camera", bounds=[1040, 60, 790, 460],
                    keys=[dict(frame=0, sourceFrame=32), dict(beatId="openBox", sourceFrame=0)])
        props = dict(box=dict(type="paper-model", shape="section-box", height=.9))
        for page in (lesson, clip):
            spec = dict(schema="ShowResources/v1", props=props, pages={"lantern-cutaway": page})
            media.resources(spec)
            bind_pages(spec, plan, media.valid)
            track = page.get("keys", node["keys"])
            track[0]["frame"] = 9
            with self.assertRaisesRegex(ContractError, "frame"):
                bind_pages(spec, plan, media.valid)
        for page in (dict(clip, bounds=[500, 310, 620, 380]), dict(clip, muted=False),
                     dict(lesson, camera=[]), dict(lesson, nodes=[dict(node, prop="missing")])):
            with self.assertRaises(ContractError):
                media.resources(dict(schema="ShowResources/v1", props=props, pages={"p": page}))
