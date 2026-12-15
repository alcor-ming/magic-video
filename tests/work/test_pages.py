from importlib import import_module
import unittest

from contracts.generation.canonical import ContractError
from core.domain.work.plan import check_bindings
from tests.contract.test_director import PLAIN, SHELL, compile_pair

resources = import_module("core.media.import.inputs").resources


class Pages(unittest.TestCase):
    def test_reject_unbound_and_simulated_evidence(self):
        page = dict(type="sim-ui", nodes=[dict(id="a", text="CHAT", kind="input", bounds=[500, 500, 600, 70])],
                    events=[dict(beatId="tap", target="a", action="click")])
        spec = dict(schema="ShowResources/v1", pages={"lantern-cutaway": page})
        show = PLAIN+"\nbeats:\n  - {beatId: tap, action: click, anchor: 215, screenIds: [section]}\n"
        resources(spec)
        check_bindings(spec, compile_pair(show)[0])
        for bad in (PLAIN, show.replace("click", "cut"),
                    show.replace("215", "215, evidenceRefs: [real]"), show+SHELL):
            with self.assertRaises(ContractError):
                check_bindings(spec, compile_pair(bad)[0])
        for bad in [dict(page, simulated=False), dict(page, events=[dict(action="click", target="other", frame=5)]),
                    dict(page, events=[dict(action="scroll", target="a", frame=5)]),
                    dict(type="desk-machine", mode="video", strips=[], events=[]),
                    dict(type="blueprint-board", nodes=[]), dict(type="save-card", title="A", points=["B"]*4)]:
            with self.assertRaises(ContractError):
                resources(dict(spec, pages=dict(bad=bad)))

    def test_shell_and_save_card(self):
        spec = dict(schema="ShowResources/v1", texts=dict(series="AA"),
                    shells=dict(club=dict(brandTextRef="series", dots=["#abc", "#cba"])),
                    actors={who: dict(uri="asset://work/actor", faceBox=[.1, .1, .8, .6]) for who in ("mei", "lin")},
                    speakers={who: dict(displayName=who, actorRef=who, portraitCrop=[0, 0, 1, .75])
                              for who in ("mei", "lin")})
        resources(spec)
        plan = compile_pair(PLAIN+"\n"+SHELL)[0]
        check_bindings(spec, plan)
        spec["speakers"]["mei"]["actorRef"] = "missing"
        with self.assertRaisesRegex(ContractError, "actorRef"):
            check_bindings(spec, plan)
        for change in (dict(brandTextRef="missing"), dict(dots=["#def"]), dict(anchor=[0])):
            with self.assertRaises(ContractError):
                resources(dict(spec, shells=dict(club={**spec["shells"]["club"], **change})))
        spec["pages"] = {"lantern-cutaway": dict(type="save-card", title="SAVE")}
        with self.assertRaisesRegex(ContractError, "lantern-cutaway"):
            check_bindings(spec, compile_pair(PLAIN)[0])
