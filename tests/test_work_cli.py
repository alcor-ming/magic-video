from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stderr, redirect_stdout
import importlib.util
import io
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest import mock


REPO = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("work_cli", REPO / ".studio" / "work.py")
assert SPEC and SPEC.loader
WORK_CLI = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(WORK_CLI)


class WorkCliTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        (self.root / ".studio").mkdir()
        shutil.copytree(REPO / ".studio" / "templates", self.root / ".studio" / "templates")
        for identity in ("main", "douyin-9x16", "wide", "bilibili-16x9"):
            WORK_CLI.account_service(self.root).put("account", identity, {"name": identity})
        WORK_CLI.account_service(self.root).put("series", "alpha", {"name": "Alpha", "design": "stage-full"})

    def tearDown(self) -> None:
        self.temporary.cleanup()

    def invoke(self, *arguments: str, expected: int = 0) -> str:
        if "new" in arguments and "hyperframes_video" in arguments and "--account" not in arguments:
            arguments += ("--account", "main")
        if "new" in arguments and "hyperframes_video" in arguments:
            if "--purpose" not in arguments:
                arguments += ("--purpose", "standard")
            if "--series" not in arguments and "--purpose" in arguments and arguments[arguments.index("--purpose") + 1] != "test":
                arguments += ("--series", "alpha")
            if "--variant-id" not in arguments and arguments[arguments.index("--purpose") + 1] != "test":
                arguments += ("--variant-id", "main")
        if len(arguments) > 2 and arguments[:2] == ("variant", "add") and "--account" not in arguments:
            arguments += ("--account", arguments[2])
        stdout = io.StringIO()
        stderr = io.StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            result = WORK_CLI.main(['--json', *arguments], root=self.root)
        self.assertEqual(expected, result, stderr.getvalue())
        return stdout.getvalue().strip() or stderr.getvalue().strip()

    def new_work(self, title: str = "Test Work") -> tuple[str, Path]:
        work_id = self.invoke("new", title, "--workflow", "hyperframes_video")
        return work_id, WORK_CLI.locate_work(self.root, work_id)[0]

    def test_root_show_without_json_still_takes_operation_locks(self):
        from contextlib import nullcontext
        with mock.patch('windows_runtime.file_lock', return_value=nullcontext()) as lock, redirect_stdout(io.StringIO()):
            self.assertEqual(0, WORK_CLI.main(['root', 'show', '--json'], root=self.root))
            lock.assert_not_called()
            self.assertEqual(0, WORK_CLI.main(['root', 'show'], root=self.root))
        self.assertEqual(['operations.lock', 'catalog.lock'], [call.args[0].name for call in lock.call_args_list])

    def test_list_with_no_works_or_runtime_returns_empty_without_mkdir(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            output = io.StringIO()
            with redirect_stdout(output):
                self.assertEqual(0, WORK_CLI.main(['list', '--json'], root=root))
            self.assertEqual([], json.loads(output.getvalue()))
            self.assertEqual([], list(root.iterdir()))

    def test_explicit_missing_variant_never_falls_back_to_main(self):
        work_id, _ = self.new_work()
        result = self.invoke("--work", work_id, "--variant", "missing", "status", expected=2)
        self.assertIn("Unknown variant: missing", result)

    def test_naming_lock_recovers_dead_local_owner(self) -> None:
        lock = self.root / ".studio" / ".runtime" / "naming.lock.d"
        lock.mkdir(parents=True)
        (lock / "owner.json").write_text(
            json.dumps(
                {
                    "pid": 12345,
                    "host": WORK_CLI.socket.gethostname(),
                    "platform": WORK_CLI.sys.platform,
                    "acquired_at": WORK_CLI.now(),
                }
            ),
            encoding="utf-8",
        )
        with mock.patch.object(WORK_CLI.os, "kill", side_effect=ProcessLookupError):
            with WORK_CLI.naming_lock(self.root, timeout=0.01):
                self.assertEqual(WORK_CLI.os.getpid(), json.loads((lock / "owner.json").read_text())["pid"])
        self.assertFalse(lock.exists())

    def test_plan_metadata_uses_adopted_identity_and_shared_inputs(self):
        _, work = self.new_work()
        variant = work / 'variants/main'
        path = variant / 'ANIMATION_PLAN.md'
        metadata = WORK_CLI.read_frontmatter(path)
        self.assertEqual(work.name, metadata['work'])
        self.assertEqual('main', metadata['variant'])
        self.assertNotIn('.pending-', path.read_text())
        self.assertEqual('shared/RESEARCH.md', metadata['inputs']['RESEARCH.md']['path'])
        self.assertEqual(1, metadata['research_revision'])
        self.assertEqual(1, path.read_text().count('<!-- plan-metadata:start -->'))
        self.assertEqual(WORK_CLI.read_json(variant / 'variant.yaml')['appearance_lock']['sha256'],
                         metadata['appearance_lock_sha256'])

    @staticmethod
    def update_frontmatter(path: Path, **updates: object) -> None:
        lines = path.read_text(encoding="utf-8").splitlines()
        end = lines.index("---", 1)
        data = json.loads("\n".join(lines[1:end]))
        data.update(updates)
        path.write_text(
            "---\n" + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n---\n" + "\n".join(lines[end + 1 :]) + "\n",
            encoding="utf-8",
        )

    def prepare_preview(self, work: Path, variant_id: str = "main", content: bytes = b"draft") -> Path:
        variant = work / "variants" / variant_id
        self.update_frontmatter(variant / "ANIMATION_PLAN.md", status="approved")
        self.update_frontmatter(WORK_CLI.input_path(variant, "RESEARCH.md"), status="ready")
        project = variant / "project"
        project.mkdir(exist_ok=True)
        (project / "index.html").write_text("<html></html>", encoding="utf-8")
        (project / "compositions").mkdir(exist_ok=True)
        (project / "compositions" / "main.html").write_text("<section id='S01'></section>", encoding="utf-8")
        (project / "DESIGN.md").write_text("# Design\n", encoding="utf-8")
        (project / "project-config.json").write_text("{}\n", encoding="utf-8")
        (project / "node_modules").mkdir(exist_ok=True)
        (project / "node_modules" / "ignored.js").write_text("ignored", encoding="utf-8")
        draft = self.root / f"{variant_id}-draft.mp4"
        draft.write_bytes(content)
        return draft

    def test_new_variant_and_status(self) -> None:
        work_id, work = self.new_work("中文标题")
        self.assertTrue((work / "shared" / "SCRIPT.md").is_file())
        self.assertTrue((work / "shared" / "RESEARCH.md").is_file())
        self.assertEqual("16:9", json.loads((work / "variants" / "main" / "variant.yaml").read_text())["ratio"])
        self.assertFalse((work / "variants" / "main" / "PACKAGE.md").exists())
        self.assertEqual(work_id, (self.root / ".studio" / ".runtime" / "current-work").read_text().strip())
        self.assertEqual("hyperframes_video", WORK_CLI.read_frontmatter(work / "WORK.md")["workflow"])

        script = work / "shared" / "SCRIPT.md"
        script.write_text(script.read_text(encoding="utf-8") + "正文\n", encoding="utf-8")
        self.update_frontmatter(script, revision=2)
        self.update_frontmatter(work / "shared" / "RESEARCH.md", status="ready", revision=3, script_revision=2)
        self.invoke("variant", "add", "douyin-9x16", "--from", "main", "--profile", "kami_editorial")
        copied_variant = work / "variants" / "douyin-9x16"
        copied = copied_variant / "SCRIPT.md"
        self.assertIn("正文", copied.read_text(encoding="utf-8"))
        self.assertEqual(2, json.loads((copied_variant / "variant.yaml").read_text())["script_revision"])
        self.assertEqual(3, WORK_CLI.read_frontmatter(copied_variant / "ANIMATION_PLAN.md")["research_revision"])
        self.assertEqual("ready", WORK_CLI.read_frontmatter(copied_variant / "RESEARCH.md")["status"])
        status = json.loads(self.invoke("status"))
        self.assertEqual("douyin-9x16", status["variant"]["id"])

    def test_workflow_is_required(self) -> None:
        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            WORK_CLI.main(["new", "Missing workflow"], root=self.root)

    def test_script_text_excludes_scene_index_and_preserves_legacy_anchors(self) -> None:
        _, work = self.new_work()
        script = work / "shared" / "SCRIPT.md"
        narration = "<!-- P001 -->\nOriginal narration.\n\n<!-- P002 -->\nSecond paragraph."
        header = '---\n{"revision":1}\n---\n\n'
        script.write_text(header + narration + "\n", encoding="utf-8")
        original = self.invoke("script", "text")
        anchored = self.invoke("script", "text", "--anchors")
        self.assertEqual(narration, anchored)
        self.assertNotIn("P001", original)
        index = ("<!-- scene-index:start -->\n## Scene index (not narration)\n"
                 "| Scene | Anchor | Budget | Research direction |\n"
                 "| S02 | P002 | 12s | This must never be spoken |\n<!-- scene-index:end -->")
        for content in (index + "\n\n" + narration, narration + "\n\n" + index):
            script.write_text(header + content + "\n", encoding="utf-8")
            self.assertEqual(original, self.invoke("script", "text"))
            self.assertEqual(anchored, self.invoke("script", "text", "--anchors"))
        for content in (index.replace("<!-- scene-index:end -->", ""), index + index):
            script.write_text(header + narration + content, encoding="utf-8")
            self.assertIn("paired scene-index", self.invoke("script", "text", expected=2))

    def test_legacy_draft_without_research_keeps_original_lifecycle(self) -> None:
        _, work = self.new_work()
        movie = self.prepare_preview(work)
        variant = work / "variants" / "main"
        self.update_frontmatter(variant / "ANIMATION_PLAN.md", research_revision=None)
        WORK_CLI.input_path(variant, "RESEARCH.md").unlink()
        self.assertEqual("draft-v001", self.invoke("preview", "register", str(movie)))
        preview = variant / "previews" / "draft-v001"
        self.assertNotIn("input_sha256", WORK_CLI.preview_metadata(preview))
        self.assertEqual("draft-v001", self.invoke("preview", "accept", "draft-v001"))
        self.assertTrue(Path(self.invoke("finalize", str(movie), "--qa-passed")).is_file())

    def test_detached_work_keeps_foreground_and_explicit_binding_is_isolated(self) -> None:
        foreground_id, _ = self.new_work("Foreground")
        self.invoke("variant", "add", "wide", "--from", "main")

        background_id = self.invoke(
            "new", "Background", "--workflow", "hyperframes_video", "--detached", "--design", "stage-full"
        )
        runtime = self.root / ".studio" / ".runtime"
        self.assertEqual(foreground_id, (runtime / "current-work").read_text().strip())
        self.assertEqual("wide", (runtime / "current-variant").read_text().strip())

        status = json.loads(self.invoke("--work", background_id, "status"))
        self.assertEqual("main", status["variant"]["id"])
        self.invoke("--work", background_id, "--variant", "main", "wait", "script_approval")
        row = next(item for item in json.loads(self.invoke("list")) if item["id"] == background_id)
        self.assertEqual("waiting_user", row["status"])
        self.assertEqual("script_approval", row["wait_for"])
        self.assertEqual(foreground_id, (runtime / "current-work").read_text().strip())
        self.assertEqual("wide", (runtime / "current-variant").read_text().strip())

    def test_external_work_root_is_persisted_and_used(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            external = Path(temporary)
            (external / "works").mkdir(parents=True)

            configured = json.loads(self.invoke("root", "set", str(external)))
            self.assertTrue(configured["configured"])
            self.assertEqual(str(external), configured["work_root"])
            WORK_CLI.account_service(self.root).put("account", "main", {"name": "External fixture"})
            WORK_CLI.account_service(self.root).put("series", "alpha", {"name": "Alpha", "design": "stage-full"})
            work_id = self.invoke("new", "External", "--workflow", "hyperframes_video")
            self.assertTrue((external / "works" / "alpha" / work_id).is_dir())
            self.assertEqual(work_id, (external / ".runtime" / "current-work").read_text().strip())
            self.assertFalse((self.root / "works").exists())
            self.invoke("list")
            self.assertFalse((external / "works/parked").exists())
            self.assertFalse((external / "works/archive").exists())

    def test_work_ids_and_series_numbers_are_independent_of_titles_and_sorted(self) -> None:
        first_id, first = self.new_work("Video A")
        second_id, second = self.new_work("Video B")

        self.assertEqual("work-hyperframes_video-001-Video-A", first_id)
        self.assertEqual("work-hyperframes_video-002-Video-B", second_id)
        self.assertEqual("Video A", WORK_CLI.read_frontmatter(first / "WORK.md")["title"])
        self.assertEqual(1, WORK_CLI.read_frontmatter(first / "WORK.md")["series_number"])
        self.assertEqual(2, WORK_CLI.read_frontmatter(second / "WORK.md")["series_number"])
        self.assertEqual(first_id, WORK_CLI.read_frontmatter(first / "WORK.md")["id"])
        self.assertEqual("Lucy Guo-创业", self.invoke("--work", first_id, "name", "Lucy Guo-创业"))
        self.assertEqual("李飞飞-AI工作", self.invoke("--work", second_id, "name", "李飞飞-AI工作"))
        self.assertEqual("999-Lucy Guo-转型", self.invoke("--work", first_id, "name", "999-Lucy Guo-转型"))
        self.assertEqual("999-Lucy Guo-转型", WORK_CLI.read_frontmatter(first / "WORK.md")["title"])
        self.assertEqual(1, WORK_CLI.read_frontmatter(first / "WORK.md")["series_number"])
        self.assertIn("# 李飞飞-AI工作", (second / "WORK.md").read_text(encoding="utf-8"))

        rows = json.loads(self.invoke("list"))
        self.assertEqual([first_id, second_id], [row["id"] for row in rows])
        self.assertIn("T", rows[0]["created_at"])

        numbered_id, numbered = self.new_work("007-Old video")
        future_id, _ = self.new_work("Future video")
        self.assertEqual("work-hyperframes_video-003-007-Old-video", numbered_id)
        self.assertEqual("007-Old video", WORK_CLI.read_frontmatter(numbered / "WORK.md")["title"])
        self.assertEqual("新主题", self.invoke("--work", future_id, "name", "新主题"))

    def test_detached_concurrent_work_creation_allocates_unique_ids(self) -> None:
        def create(title: str) -> None:
            WORK_CLI.command_new(
                self.root,
                WORK_CLI.build_parser().parse_args([
                    "new", title, "--workflow", "hyperframes_video", "--purpose", "standard",
                    "--series", "alpha", "--account", "main", "--detached",
                ]),
            )

        with mock.patch("builtins.print"), ThreadPoolExecutor(max_workers=2) as executor:
            list(executor.map(create, ("Same title", "Same title")))

        ids = {row["id"] for row in json.loads(self.invoke("list"))}
        self.assertEqual({"work-hyperframes_video-001-Same-title", "work-hyperframes_video-002-Same-title"}, ids)

    def test_legacy_archive_directory_is_ignored(self) -> None:
        (self.root / "works" / "archive" / "tasks" / "001-legacy").mkdir(parents=True)
        self.assertEqual([], json.loads(self.invoke("list")))
        self.new_work()

    def test_wait_park_resume_archive_and_reopen(self) -> None:
        work_id, work = self.new_work()
        self.invoke("wait", "voiceover")
        state = json.loads((work / "variants" / "main" / "variant.yaml").read_text())
        self.assertEqual("waiting_asset", state["status"])

        self.invoke("park")
        self.assertTrue(work.is_dir())
        self.assertTrue((work / ".runtime" / "parked.json").is_file())
        self.assertEqual(state, json.loads((work / "variants" / "main" / "variant.yaml").read_text()))
        self.invoke("resume")
        self.assertTrue(work.is_dir())
        self.assertFalse((work / ".runtime" / "parked.json").exists())
        state = json.loads((work / "variants" / "main" / "variant.yaml").read_text())
        self.assertEqual("waiting_asset", state["status"])

        archived_path = Path(self.invoke("archive", "--outcome", "abandoned"))
        self.assertTrue(archived_path.is_dir())
        self.assertEqual("archive", WORK_CLI.locate_work(self.root, work_id)[1])
        self.assertEqual("archived", WORK_CLI.read_json(work / "variants/main/variant.yaml")["lifecycle"])
        reopened_path = Path(self.invoke("reopen", work_id))
        self.assertEqual(work, reopened_path)
        self.assertEqual("active", WORK_CLI.locate_work(self.root, work_id)[1])
        self.assertEqual("active", WORK_CLI.read_json(work / "variants/main/variant.yaml")["lifecycle"])

    def test_preview_registration_is_approved_snapshot_and_idempotent(self) -> None:
        _, work = self.new_work()
        draft = self.prepare_preview(work)
        variant = work / "variants" / "main"

        draft_id = self.invoke("preview", "register", str(draft))
        self.assertEqual("draft-v001", draft_id)
        self.assertEqual(draft_id, self.invoke("preview", "register", str(draft)))
        snapshot = variant / "previews" / draft_id / "source-snapshot"
        self.assertTrue((snapshot / "compositions" / "main.html").is_file())
        self.assertFalse((snapshot / "node_modules").exists())

        self.invoke("preview", "accept", draft_id)
        state = json.loads((variant / "variant.yaml").read_text())
        self.assertEqual(draft_id, state["accepted_preview"])
        self.assertEqual(1, state["accepted_plan_revision"])

        state["plan_revision"] = 2
        (variant / "variant.yaml").write_text(json.dumps(state), encoding="utf-8")
        result = self.invoke("preview", "accept", draft_id, expected=2)
        self.assertIn("different Plan revision", result)

    def test_card_snapshot_update_preserves_project_and_previous_draft(self):
        cards = self.root / 'cards'
        shutil.copytree(REPO / '.studio/designs/stage-full', cards / 'stage-full')
        with mock.patch.object(WORK_CLI.designs, 'CARD_DIR', cards):
            _, work = self.new_work()
            variant = work / 'variants/main'
            self.assertNotIn('design_snapshot', WORK_CLI.read_json(variant / 'variant.yaml'))
            draft = self.prepare_preview(work)
            plan_path = variant / 'ANIMATION_PLAN.md'
            from test_v370 import plan
            WORK_CLI.atomic_write(plan_path, '---\n' + json.dumps(WORK_CLI.read_frontmatter(plan_path))
                                  + '\n---\n' + plan().split('---\n', 2)[2])
            project = variant / 'project'
            (project / 'index.html').write_text('<div id="S01" data-start="0" data-duration="4" data-composition-src="compositions/main.html"></div>')
            project_copy = project / 'local-asset.txt'
            project_copy.write_text('Work-specific modification')
            visual = self.invoke('preview', 'register', '--purpose', 'plan')
            self.invoke('preview', 'accept', visual)
            self.invoke('workflow', 'advance', 'plan', '--sha256', WORK_CLI.file_sha256(plan_path))
            first = self.invoke('preview', 'register', str(draft))
            state = WORK_CLI.read_json(variant / 'variant.yaml')
            state.update(current_cover='cover/cover.png', cover_id='fixture-cover')
            WORK_CLI.write_variant(variant, state)
            self.invoke('preview', 'accept', first)
            state = WORK_CLI.read_json(variant / 'variant.yaml')
            state['current_final'] = 'fixture-final'
            state['accepted_generated_covers'] = [
                {'file': 'cover.png', 'source': 'covers/cover.png', 'sha256': 'a' * 64},
            ]
            WORK_CLI.write_variant(variant, state)
            self.assertEqual('fixture-cover', state['accepted_cover'])
            self.assertEqual(first, state['draft_acceptance']['draft_id'])
            self.assertTrue(state['confirmations'])
            state_path = variant / 'variant.yaml'
            before = state_path.read_bytes(), plan_path.read_bytes()
            self.assertEqual([], json.loads(self.invoke('variant', 'design-update'))['files'])
            self.assertEqual(before, (state_path.read_bytes(), plan_path.read_bytes()))
            old = state['design_files']
            frozen = variant / 'previews' / first / 'design-snapshot'
            original = (frozen / 'card/GUIDE.md').read_bytes()
            (cards / 'stage-full/GUIDE.md').write_text('Updated guidance')
            rig = cards / 'stage-full/assets/stage-rig/stage-rig.js'
            rig.write_text(rig.read_text() + '\n// source update\n')
            status = json.loads(self.invoke('status'))
            self.assertIn('卡片自本 Draft 后有变化', status['design_changes']['message'])
            with mock.patch.object(WORK_CLI, 'command_preview_open', return_value={'target': 'current'}) as opened:
                report = json.loads(self.invoke('variant', 'design-update'))
                self.assertEqual('current', opened.call_args.args[1].preview_id)
            self.assertIn('stage-full/stage-rig', report['reinstall_assets'])
            self.assertEqual('Work-specific modification', project_copy.read_text())
            self.assertEqual(original, (frozen / 'card/GUIDE.md').read_bytes())
            updated = WORK_CLI.read_json(state_path)
            self.assertNotEqual(old['path'], updated['design_files']['path'])
            self.assertEqual(state['plan_revision'] + 1, updated['plan_revision'])
            self.assertFalse(updated['confirmations'])
            self.assertNotIn('draft_acceptance', updated)
            self.assertNotIn('accepted_generated_covers', updated)
            for key in ('accepted_cover', 'accepted_preview', 'accepted_visual_plan',
                        'accepted_visual_plan_design_files_sha256', 'accepted_plan_revision',
                        'accepted_script_revision', 'current_final'):
                self.assertIsNone(updated[key], key)
            metadata = WORK_CLI.read_frontmatter(plan_path)
            self.assertEqual('draft', metadata['status'])
            self.assertNotIn('visual_plan', metadata)
            WORK_CLI.checked_preview(variant, first)
            self.assertIn('not approved', self.invoke('preview', 'register', str(draft), expected=2))
            self.invoke('plan', 'refresh')
            self.invoke('workflow', 'advance', 'plan', '--sha256', WORK_CLI.file_sha256(plan_path))
            self.assertEqual('draft-v002', self.invoke('preview', 'register', str(draft)))
            self.assertNotIn('design_changes', json.loads(self.invoke('status')))

    def test_preview_rejects_unapproved_plan(self) -> None:
        _, work = self.new_work()
        variant = work / "variants" / "main"
        state = WORK_CLI.read_json(variant / "variant.yaml")
        state.pop("line", None)  # Historical Variants retain the direction gate.
        self.update_frontmatter(variant / "ANIMATION_PLAN.md", plan_format="3.5.2", line=None)
        WORK_CLI.write_variant(variant, state)
        draft = self.root / "draft.mp4"
        draft.write_bytes(b"draft")
        result = self.invoke("preview", "register", str(draft), expected=2)
        self.assertIn("not approved", result)
        self.assertFalse((variant / "previews" / "draft-v001").exists())

    def test_preview_rejects_stale_research(self) -> None:
        _, work = self.new_work()
        variant = work / "variants" / "main"
        self.update_frontmatter(variant / "ANIMATION_PLAN.md", status="approved")
        draft = self.root / "draft.mp4"
        draft.write_bytes(b"draft")
        result = self.invoke("preview", "register", str(draft), expected=2)
        self.assertIn("RESEARCH.md is not ready", result)
        self.assertFalse((variant / "previews" / "draft-v001").exists())

    def test_finalize_stays_active_and_rotates_video_with_its_receipt(self) -> None:
        work_id, work = self.new_work()
        draft = self.prepare_preview(work)
        self.invoke("preview", "register", str(draft))
        self.invoke("preview", "accept", "draft-v001")
        final_one = self.root / "final-one.mp4"
        final_one.write_bytes(b"final-one")

        self.invoke("finalize", str(final_one), "--qa-passed")
        self.assertEqual(b"final-one", (work / "variants" / "main" / "final" / "final.mp4").read_bytes())
        self.assertEqual("active", WORK_CLI.locate_work(self.root, work_id)[1])
        self.assertEqual("active", WORK_CLI.read_json(work / "variants/main/variant.yaml")["lifecycle"])
        manifest_path = work / "variants" / "main" / "final" / "manifest.json"
        first_manifest = manifest_path.read_bytes()
        first_receipt = WORK_CLI.file_sha256(manifest_path)

        active_final = Path(self.invoke("finalize", str(final_one), "--qa-passed"))
        self.assertTrue(active_final.is_file())
        self.assertIn("/alpha/", active_final.as_posix())
        self.assertEqual(first_manifest, (active_final.parent / "manifest.json").read_bytes())
        active_variant = active_final.parent.parent
        receipt_path = active_variant / ".runtime" / "finalize.json"
        receipt = WORK_CLI.read_json(receipt_path)
        receipt["state"] = "promoted"
        WORK_CLI.write_json(receipt_path, receipt)
        (self.root / ".studio" / ".runtime" / "current-work").write_text(work_id, encoding="utf-8")
        (self.root / ".studio" / ".runtime" / "current-variant").write_text("main", encoding="utf-8")
        with mock.patch.object(WORK_CLI, "command_finalize_video", side_effect=AssertionError("must reuse promoted Final")):
            self.assertEqual(str(active_final), self.invoke("--work", work_id, "finalize", str(final_one), "--qa-passed"))
        self.assertEqual("complete", json.loads((active_variant / ".runtime" / "finalize.json").read_text())["state"])
        self.assertTrue((self.root / ".studio" / ".runtime" / "current-work").exists())
        self.assertEqual([], list((active_final.parent / "history").glob("*/manifest.json")))

        self.assertEqual(b"final-one", active_final.read_bytes())
        final_two = self.root / "final-two.mp4"
        final_two.write_bytes(b"final-two")
        second = Path(self.invoke("finalize", str(final_two), "--qa-passed"))
        history = second.parent / "history" / first_receipt
        self.assertEqual(b"final-one", (history / "final.mp4").read_bytes())
        self.assertEqual(first_manifest, (history / "manifest.json").read_bytes())
        self.assertEqual(b"final-two", second.read_bytes())
        self.assertEqual("active", WORK_CLI.locate_work(self.root, work_id)[1])
        self.assertEqual(str(second), self.invoke("finalize", str(final_two), "--qa-passed"))
        self.assertEqual([history], list((second.parent / "history").iterdir()))

    def test_finalize_accepts_legacy_digest_with_identical_render_mirror(self) -> None:
        _, work = self.new_work()
        draft = self.prepare_preview(work)
        self.invoke("preview", "register", str(draft))
        self.invoke("preview", "accept", "draft-v001")
        variant = work / "variants" / "main"
        preview = variant / "previews" / "draft-v001"
        metadata = WORK_CLI.preview_metadata(preview)
        frozen = variant / ".runtime" / "render-legacy" / "source-snapshot"
        shutil.copytree(preview / "source-snapshot", frozen)
        candidate = self.root / "legacy-final.mp4"
        candidate.write_bytes(b"legacy-final")
        state = json.loads((variant / "variant.yaml").read_text(encoding="utf-8"))
        state["accepted_visual_plan"] = "plan-v001"
        (variant / "variant.yaml").write_text(json.dumps(state), encoding="utf-8")
        WORK_CLI.write_json(
            variant / ".runtime" / "render.json",
            {
                "purpose": "final",
                "source_preview": "draft-v001",
                "parent_snapshot_sha256": metadata["snapshot_sha256"],
                "snapshot_sha256": metadata["snapshot_sha256"],
                "source_snapshot": ".runtime/render-legacy/source-snapshot",
                "changed_files": [],
                "output_sha256": WORK_CLI.file_sha256(candidate),
                "script_revision": 1,
                "plan_revision": 1,
            },
        )

        with mock.patch.object(WORK_CLI, "snapshot_digest", return_value="f" * 64):
            promoted_final = Path(self.invoke("finalize", str(candidate), "--qa-passed"))

        evidence = json.loads(
            (promoted_final.parent.parent / ".runtime" / "qa" / "legacy-snapshot-compatibility.json").read_text()
        )
        self.assertEqual(metadata["snapshot_sha256"], evidence["recorded_snapshot_sha256"])
        self.assertEqual("f" * 64, evidence["current_snapshot_sha256"])
        self.assertGreater(evidence["verified_file_count"], 0)

    def test_finalize_rejects_legacy_digest_when_render_mirror_differs(self) -> None:
        _, work = self.new_work()
        draft = self.prepare_preview(work)
        self.invoke("preview", "register", str(draft))
        self.invoke("preview", "accept", "draft-v001")
        variant = work / "variants" / "main"
        preview = variant / "previews" / "draft-v001"
        metadata = WORK_CLI.preview_metadata(preview)
        frozen = variant / ".runtime" / "render-legacy" / "source-snapshot"
        shutil.copytree(preview / "source-snapshot", frozen)
        (frozen / "index.html").write_text("changed", encoding="utf-8")
        candidate = self.root / "legacy-final.mp4"
        candidate.write_bytes(b"legacy-final")
        state = json.loads((variant / "variant.yaml").read_text(encoding="utf-8"))
        state["accepted_visual_plan"] = "plan-v001"
        (variant / "variant.yaml").write_text(json.dumps(state), encoding="utf-8")
        WORK_CLI.write_json(
            variant / ".runtime" / "render.json",
            {
                "purpose": "final",
                "source_preview": "draft-v001",
                "parent_snapshot_sha256": metadata["snapshot_sha256"],
                "snapshot_sha256": metadata["snapshot_sha256"],
                "source_snapshot": ".runtime/render-legacy/source-snapshot",
                "changed_files": [],
                "output_sha256": WORK_CLI.file_sha256(candidate),
                "script_revision": 1,
                "plan_revision": 1,
            },
        )
        with mock.patch.object(WORK_CLI, "snapshot_digest", return_value="f" * 64):
            result = self.invoke("finalize", str(candidate), "--qa-passed", expected=2)
        self.assertIn("legacy final-render snapshot differs", result)
        self.assertTrue(work.is_dir())

    def test_finalize_stays_active_until_each_variant_is_explicitly_archived(self) -> None:
        work_id, work = self.new_work()
        self.invoke("variant", "add", "bilibili-16x9", "--from", "main", "--ratio", "16:9")

        for variant_id in ("main", "bilibili-16x9"):
            self.invoke("variant", "use", variant_id)
            draft = self.prepare_preview(work, variant_id, content=variant_id.encode())
            self.invoke("preview", "register", str(draft))
            self.invoke("preview", "accept", "draft-v001")
            final = self.root / f"{variant_id}-final.mp4"
            final.write_bytes((variant_id + "-final").encode())
            output = Path(self.invoke("finalize", str(final), "--qa-passed"))
            self.assertIn("/alpha/", output.as_posix())
            self.assertEqual("active", WORK_CLI.read_json(work / "variants" / variant_id / "variant.yaml")["lifecycle"])
            if variant_id == "main":
                self.assertEqual("active", WORK_CLI.locate_work(self.root, work_id)[1])
                self.assertEqual("active", WORK_CLI.read_json(work / "variants/bilibili-16x9/variant.yaml")["lifecycle"])
            self.invoke("--variant", variant_id, "archive")
            if variant_id == "main":
                self.assertEqual("archived", WORK_CLI.read_json(work / "variants/main/variant.yaml")["lifecycle"])
                self.assertEqual("active", WORK_CLI.locate_work(self.root, work_id)[1])

        archived, location = WORK_CLI.locate_work(self.root, work_id)
        self.assertEqual("archive", location)
        self.assertEqual("archived", WORK_CLI.read_json(archived / "variants/bilibili-16x9/variant.yaml")["lifecycle"])
        self.assertEqual(work, archived)
        self.assertTrue((archived / "variants" / "main" / "final" / "final.mp4").is_file())

    def test_final_manifest_failure_restores_prior_video_metadata_and_state(self):
        _, work = self.new_work()
        draft = self.prepare_preview(work)
        self.invoke("preview", "register", str(draft))
        self.invoke("preview", "accept", "draft-v001")
        first, second = self.root / "one.mp4", self.root / "two.mp4"
        first.write_bytes(b"original")
        second.write_bytes(b"replacement")
        self.invoke("finalize", str(first), "--qa-passed")
        variant = work / "variants/main"
        paths = [variant / name for name in ("final/final.mp4", "final/manifest.json", "variant.yaml")]
        before = [path.read_bytes() for path in paths]
        original_write = WORK_CLI.write_json
        def fail_manifest(path, data):
            if path == variant / "final/manifest.json":
                raise OSError("injected manifest write failure")
            original_write(path, data)
        with mock.patch.object(WORK_CLI, "write_json", side_effect=fail_manifest):
            with self.assertRaisesRegex(OSError, "injected manifest"):
                self.invoke("finalize", str(second), "--qa-passed")
        self.assertEqual(before, [path.read_bytes() for path in paths])
        self.assertTrue((variant / ".runtime/final-promotion/restored.json").is_file())
        original_replace = WORK_CLI.os.replace
        def fail_commit(source, target):
            if Path(target).name == "committed.json":
                raise OSError("injected commit marker failure")
            original_replace(source, target)
        with mock.patch.object(WORK_CLI.os, "replace", side_effect=fail_commit):
            with self.assertRaisesRegex(OSError, "commit marker"):
                self.invoke("finalize", str(second), "--qa-passed")
        self.assertEqual(before, [path.read_bytes() for path in paths])
        self.invoke("finalize", str(second), "--qa-passed")
        self.assertEqual(b"replacement", paths[0].read_bytes())


    def test_finalize_writes_package_description_and_reuses_bytes(self):
        work_id, work = self.new_work()
        draft = self.prepare_preview(work)
        self.invoke('preview', 'register', str(draft))
        self.invoke('preview', 'accept', 'draft-v001')
        document = work / 'WORK.md'
        document.write_text(document.read_text(encoding='utf-8') + '\n- 作品简介：xxx\n', encoding='utf-8')
        final_source = self.root / 'final-package.mp4'
        final_source.write_bytes(b'final package fixture')
        final = Path(self.invoke('finalize', str(final_source), '--qa-passed')).parent
        package = WORK_CLI.read_json(final / 'package.json')
        self.assertEqual('xxx\n', (final / '简介.md').read_text(encoding='utf-8'))
        self.assertEqual(WORK_CLI.file_sha256(final / '简介.md'), package['description']['sha256'])
        state = WORK_CLI.read_json(final.parent / 'variant.yaml')
        if state.get('current_cover'):
            cover = WORK_CLI.storage.scoped_path(final.parent, state['current_cover'])
            self.assertEqual(cover.read_bytes(), (final / cover.name).read_bytes())
        else:
            self.assertIn('cover', package['missing'])
        self.assertEqual(package, WORK_CLI.read_json(final.parent / '.runtime/finalize.json')['package'])
        original = (final / 'package.json').read_bytes()
        self.invoke('--work', work_id, 'finalize', str(final_source), '--qa-passed')
        self.assertEqual(original, (final / 'package.json').read_bytes())

    def test_final_package_work_sources_cleanup_and_collisions(self):
        _, work = self.new_work()
        variant = work / 'variants/main'
        first, second = work / 'first.png', work / 'second.webp'
        first.write_bytes(b'first cover')
        second.write_bytes(b'second cover')
        document = work / 'WORK.md'
        original = document.read_text(encoding='utf-8')
        document.write_text(original + '\n- 封面: `first.png` `missing.jpg` `second.webp`\n'
                            '- 封面：`ignored.png`\n- 作品简介: description\n', encoding='utf-8')
        package = WORK_CLI.write_final_package(work, variant, {})
        final = variant / 'final'
        self.assertEqual(['first.png', 'second.webp'], [item['file'] for item in package['covers']])
        self.assertEqual(['first.png', 'second.webp'], [item['source'] for item in package['covers']])
        self.assertEqual([], package['missing'])
        stamp = (final / 'first.png').stat().st_mtime_ns
        self.assertEqual(package, WORK_CLI.write_final_package(work, variant, {}))
        self.assertEqual(stamp, (final / 'first.png').stat().st_mtime_ns)
        (final / 'manifest.json').write_bytes(b'bound manifest')
        (final / 'unknown.png').write_bytes(b'keep unknown')
        document.write_text(original + '\n- 封面：`second.webp`\n', encoding='utf-8')
        reduced = WORK_CLI.write_final_package(work, variant, {})
        self.assertEqual(['description'], reduced['missing'])
        self.assertFalse((final / 'first.png').exists())
        self.assertFalse((final / '简介.md').exists())
        self.assertEqual(b'bound manifest', (final / 'manifest.json').read_bytes())
        self.assertEqual(b'keep unknown', (final / 'unknown.png').read_bytes())
        other = work / 'other'
        other.mkdir()
        (other / 'second.webp').write_bytes(b'different source')
        document.write_text(original + '\n- 封面：`second.webp` `other/second.webp`\n', encoding='utf-8')
        with self.assertRaises(WORK_CLI.HarnessError):
            WORK_CLI.write_final_package(work, variant, {})
        self.assertEqual(b'second cover', (final / 'second.webp').read_bytes())
        (work / 'unknown.png').write_bytes(b'new unknown')
        document.write_text(original + '\n- 封面：`unknown.png`\n', encoding='utf-8')
        with self.assertRaises(WORK_CLI.HarnessError):
            WORK_CLI.write_final_package(work, variant, {})
        self.assertEqual(b'keep unknown', (final / 'unknown.png').read_bytes())
        with self.assertRaises(WORK_CLI.HarnessError):
            WORK_CLI.write_final_package(work, variant, {'current_cover': 'final/manifest.json'})

    def test_final_package_current_cover_has_priority_and_updates(self):
        _, work = self.new_work()
        variant = work / 'variants/main'
        source = variant / 'chosen.png'
        source.write_bytes(b'chosen')
        (work / 'fallback.jpg').write_bytes(b'fallback')
        document = work / 'WORK.md'
        document.write_text(document.read_text(encoding='utf-8') + '\n- 封面：`fallback.jpg`\n', encoding='utf-8')
        state = {'current_cover': 'chosen.png'}
        first = WORK_CLI.write_final_package(work, variant, state)
        self.assertEqual(['chosen.png'], [item['file'] for item in first['covers']])
        self.assertEqual('chosen.png', first['covers'][0]['source'])
        source.write_bytes(b'updated')
        second = WORK_CLI.write_final_package(work, variant, state)
        self.assertNotEqual(first['covers'][0]['sha256'], second['covers'][0]['sha256'])
        self.assertEqual(b'updated', (variant / 'final/chosen.png').read_bytes())

    def test_index_cover_publish_without_final_writes_nothing(self):
        import argparse
        _, work = self.new_work()
        variant = work / 'variants/main'
        (variant / 'cover.png').write_bytes(b'cover')
        before = {path.relative_to(self.root): path.read_bytes() for path in self.root.rglob('*') if path.is_file()}
        with mock.patch.object(WORK_CLI, 'selected_work', return_value=(work, 'active')), \
                mock.patch.object(WORK_CLI, 'selected_variant', return_value=(variant, {'current_cover': 'cover.png'})), \
                mock.patch.dict(WORK_CLI.os.environ, {'HYPERFRAMES_AI_RESOLVED_CONFIG': '{"export_mode":"index"}'}):
            with self.assertRaisesRegex(WORK_CLI.HarnessError, '^Index export needs a Final; run finalize first$'):
                WORK_CLI.command_cover(self.root, argparse.Namespace(cover_command='export'))
        after = {path.relative_to(self.root): path.read_bytes() for path in self.root.rglob('*') if path.is_file()}
        self.assertEqual(before, after)
        self.assertFalse((variant / 'final').exists())
        self.assertFalse((self.root / 'exports').exists())

    def test_index_finalize_and_cover_publish_use_final_package(self):
        import cover
        work_id, work = self.new_work()
        draft = self.prepare_preview(work)
        self.invoke('preview', 'register', str(draft))
        self.invoke('preview', 'accept', 'draft-v001')
        variant = work / 'variants/main'
        (variant / 'chosen.png').write_bytes(b'cover fixture')
        state = WORK_CLI.read_json(variant / 'variant.yaml')
        state['current_cover'] = 'chosen.png'
        WORK_CLI.write_variant(variant, state)
        final_source = self.root / 'index-final.mp4'
        final_source.write_bytes(b'final fixture')
        with mock.patch.dict(WORK_CLI.os.environ, {'HYPERFRAMES_AI_RESOLVED_CONFIG': '{"export_mode":"index"}'}), \
                mock.patch.object(cover, 'verify', side_effect=lambda path, **_: {
                    'files': {'chosen.png': WORK_CLI.file_sha256(path / 'chosen.png')}}):
            final = Path(self.invoke('finalize', str(final_source), '--qa-passed')).parent
            receipt = WORK_CLI.read_json(final.parent / '.runtime/finalize.json')['export']
            self.assertEqual(str(final), receipt['directory'])
            self.assertEqual({'video': 'final.mp4', 'cover': 'chosen.png'}, receipt['files'])
            self.assertEqual(b'cover fixture', (final / 'chosen.png').read_bytes())
            (final.parent / 'chosen.png').write_bytes(b'new cover')
            self.invoke('--work', work_id, 'cover', 'export')
        self.assertEqual(b'new cover', (final / 'chosen.png').read_bytes())
        episodes = WORK_CLI.read_json(self.root / 'exports/.exports.json')['episodes']
        episode = next(iter(episodes.values()))
        self.assertEqual(2, episode['version'])
        current = {item['role']: item for item in episode['files'] if item['current']}
        self.assertEqual({'video', 'cover'}, set(current))
        for item in current.values():
            self.assertTrue(item['indexed'])
            self.assertEqual(final, (self.root / item['file']).parent)
        self.assertFalse((self.root / 'exports/main').exists())


    def test_cover_export_replaces_managed_cover_from_new_render(self):
        import cover
        work_id, work = self.new_work()
        draft = self.prepare_preview(work)
        self.invoke('preview', 'register', str(draft))
        self.invoke('preview', 'accept', 'draft-v001')
        variant = work / 'variants/main'
        # Model two render outputs with the same basename in distinct render directories.
        first = variant / 'covers/render-one/cover.png'
        first.parent.mkdir(parents=True)
        first.write_bytes(b'first rendered cover')
        state = WORK_CLI.read_json(variant / 'variant.yaml')
        state['current_cover'] = first.relative_to(variant).as_posix()
        WORK_CLI.write_variant(variant, state)
        video = self.root / 'cover-replacement-final.mp4'
        video.write_bytes(b'final fixture')
        with mock.patch.object(cover, 'verify', side_effect=lambda path, **_: {
                'files': {'cover.png': WORK_CLI.file_sha256(path / 'cover.png')}}):
            final = Path(self.invoke('finalize', str(video), '--qa-passed')).parent
            old_package = WORK_CLI.read_json(final / 'package.json')
            manifest = (final / 'manifest.json').read_bytes()
            second = final.parent / 'covers/render-two/cover.png'
            second.parent.mkdir(parents=True)
            second.write_bytes(b'second rendered cover')
            state = WORK_CLI.read_json(final.parent / 'variant.yaml')
            state['current_cover'] = second.relative_to(final.parent).as_posix()
            WORK_CLI.write_variant(final.parent, state)
            with mock.patch.object(WORK_CLI.os, 'replace', wraps=WORK_CLI.os.replace) as replace:
                self.invoke('--work', work_id, 'cover', 'export')
            cover_replacements = [call.args for call in replace.call_args_list
                                  if Path(call.args[1]) == final / 'cover.png']
            self.assertEqual(1, len(cover_replacements))
            self.assertEqual(final, Path(cover_replacements[0][0]).parent)
        package = WORK_CLI.read_json(final / 'package.json')
        self.assertEqual(b'second rendered cover', (final / 'cover.png').read_bytes())
        self.assertEqual('covers/render-two/cover.png', package['covers'][0]['source'])
        self.assertEqual(WORK_CLI.file_sha256(second), package['covers'][0]['sha256'])
        self.assertNotEqual(old_package['covers'][0]['sha256'], package['covers'][0]['sha256'])
        self.assertEqual(manifest, (final / 'manifest.json').read_bytes())
        self.assertEqual(b'final fixture', (final / 'final.mp4').read_bytes())


    def interrupt_package_before_commit(self, work, variant):
        real_replace = WORK_CLI.os.replace

        def interrupted(source, target):
            if Path(target).name == 'committed.json':
                raise OSError('interrupted before commit')
            return real_replace(source, target)

        with (mock.patch.object(WORK_CLI.os, 'replace', side_effect=interrupted),
              mock.patch.object(WORK_CLI, 'recover_final_promotion'),
              self.assertRaisesRegex(OSError, 'interrupted before commit')):
            WORK_CLI.write_final_package(work, variant, {})
        return variant / '.runtime/final-promotion'

    def test_rollback_removes_same_byte_repair_of_previously_missing_cover(self):
        _, work = self.new_work()
        variant = work / 'variants/main'
        doc = work / 'WORK.md'
        doc.write_text(doc.read_text() + '\n- 封面：`image.png`\n')
        (work / 'image.png').write_bytes(b'cover')
        previous = WORK_CLI.write_final_package(work, variant, {})
        target = variant / 'final/image.png'
        target.unlink()
        journal = self.interrupt_package_before_commit(work, variant)
        data = WORK_CLI.read_json(journal / 'prepared.json')
        self.assertEqual(['image.png'], data['old_ownership']['pre_missing'])
        self.assertIs(data['files']['final/image.png'], False)
        self.assertEqual(b'cover', target.read_bytes())
        WORK_CLI.recover_final_promotion(variant)
        self.assertFalse(target.exists())
        self.assertTrue((journal / 'restored.json').is_file())
        self.assertEqual(previous, WORK_CLI.read_json(variant / 'final/package.json'))

    def test_rollback_uses_frozen_legacy_work_description(self):
        _, work = self.new_work()
        variant = work / 'variants/main'
        doc = work / 'WORK.md'
        before = doc.read_text()
        doc.write_text(before + '\n- 作品简介：original\n')
        previous = WORK_CLI.write_final_package(work, variant, {})
        (variant / '.runtime/final-package.json').unlink()
        expected = doc.read_bytes()
        journal = self.interrupt_package_before_commit(work, variant)
        self.assertEqual(expected, (journal / 'WORK.md').read_bytes())
        doc.write_text(before + '\n- 作品简介：edited after interruption\n')
        snapshot = journal / 'WORK.md'
        snapshot.write_bytes(b'edited snapshot')
        with self.assertRaisesRegex(WORK_CLI.HarnessError, 'previous Final description'):
            WORK_CLI.recover_final_promotion(variant)
        self.assertFalse((journal / 'restored.json').exists())
        snapshot.write_bytes(expected)
        WORK_CLI.recover_final_promotion(variant)
        self.assertIn('edited after interruption', doc.read_text())
        self.assertEqual(b'original\n', (variant / 'final/简介.md').read_bytes())
        self.assertEqual(previous, WORK_CLI.read_json(variant / 'final/package.json'))
        self.assertFalse((variant / '.runtime/final-package.json').exists())

    def test_rollback_preserves_unproven_legacy_cover_and_rejects_omitted_new_member(self):
        _, work = self.new_work()
        variant = work / 'variants/main'
        doc = work / 'WORK.md'
        header = doc.read_text()
        doc.write_text(header + '\n- 封面：`old.png`\n')
        (work / 'old.png').write_bytes(b'keep')
        previous = WORK_CLI.write_final_package(work, variant, {})
        (variant / '.runtime/final-package.json').unlink()
        doc.write_text(header + '\n- 封面：`new.png`\n')
        (work / 'new.png').write_bytes(b'new')
        journal = self.interrupt_package_before_commit(work, variant)
        prepared = journal / 'prepared.json'
        data = WORK_CLI.read_json(prepared)
        self.assertEqual({}, data['old_ownership']['proofs'])
        incomplete = {**data, 'files': {key: value for key, value in data['files'].items() if key != 'final/new.png'}}
        _, incomplete['temp_files'], incomplete['temp_dirs'] = WORK_CLI._promotion_temp_plan(
            data['tx_id'], incomplete['files'], kind=data['kind'])
        WORK_CLI.write_json(prepared, incomplete)
        with self.assertRaisesRegex(WORK_CLI.HarnessError, 'exact package members'):
            WORK_CLI.recover_final_promotion(variant)
        self.assertFalse((journal / 'restored.json').exists())
        self.assertEqual(b'new', (variant / 'final/new.png').read_bytes())
        WORK_CLI.write_json(prepared, data)
        WORK_CLI.recover_final_promotion(variant)
        self.assertFalse((variant / 'final/new.png').exists())
        self.assertEqual(b'keep', (variant / 'final/old.png').read_bytes())
        self.assertEqual(previous, WORK_CLI.read_json(variant / 'final/package.json'))

    def test_copy_cover_only_checks_frozen_final_video_inside_shelf_lock(self):
        from contextlib import contextmanager
        import exports

        identity, work = self.new_work()
        work = work.resolve()
        variant = work / 'variants/main'
        document = work / 'WORK.md'
        document.write_text(document.read_text() + '\n- 封面：`cover.png`\n')
        cover = work / 'cover.png'
        cover.write_bytes(b'first cover')
        video = variant / 'final/final.mp4'
        video.parent.mkdir(exist_ok=True)
        video.write_bytes(b'committed video')
        state = WORK_CLI.read_json(variant / 'variant.yaml')
        names = WORK_CLI.export_names(self.root, work, variant, state)
        package = WORK_CLI.write_final_package(work, variant, state)
        export_root = self.root.resolve() / 'exports'
        exports.publish(export_root, work, variant,
                        {'video': video, 'cover': video.parent / package['covers'][0]['file']}, **names)
        before = (export_root / exports.INDEX).read_bytes()
        cover.write_bytes(b'new cover')
        lock = exports.package_write_lock

        @contextmanager
        def change_video(path):
            with lock(path):
                video.write_bytes(b'changed during lock acquisition')
                yield

        with mock.patch.object(exports, 'package_write_lock', change_video):
            error = self.invoke('--work', identity, 'cover', 'export', expected=2)
        self.assertIn('Frozen export source changed: video', error)
        self.assertEqual(before, (export_root / exports.INDEX).read_bytes())
        receipt = variant / '.runtime/final-package.json'
        pending = WORK_CLI.read_json(receipt)['export_pending']
        self.assertEqual(['cover'], pending['roles'])
        self.assertTrue(WORK_CLI.storage.is_sha256(pending['video_sha256']))
        with self.assertRaisesRegex(WORK_CLI.HarnessError, 'recovery pending'):
            WORK_CLI.write_final_package(work, variant, state)
        video.write_bytes(b'committed video')
        shelf_paths = sorted(export_root.rglob('*'))
        shelf_files = {path: (path.read_bytes(), path.stat().st_mtime_ns) for path in shelf_paths if path.is_file()}
        pending_receipt = receipt.read_bytes()
        for invalid_digest in (None, '', 'not-a-sha256'):
            with self.subTest(video_sha256=invalid_digest):
                with self.assertRaisesRegex(WORK_CLI.HarnessError, 'Frozen export source changed: video'):
                    WORK_CLI._replay_pending_export(self.root, work, variant, {**pending, 'video_sha256': invalid_digest})
                self.assertEqual(shelf_paths, sorted(export_root.rglob('*')))
                self.assertEqual(shelf_files, {path: (path.read_bytes(), path.stat().st_mtime_ns) for path in shelf_files})
                self.assertEqual(pending_receipt, receipt.read_bytes())
        commit = WORK_CLI.commit_final_package_update

        def stop_after_shelf(*args, **kwargs):
            if kwargs.get('delivery'):
                raise OSError('interrupted after shelf commit')
            return commit(*args, **kwargs)

        with (mock.patch.object(WORK_CLI, 'commit_final_package_update', side_effect=stop_after_shelf),
              self.assertRaisesRegex(OSError, 'interrupted after shelf commit')):
            self.invoke('--work', identity, 'cover', 'export')
        after = (export_root / exports.INDEX).read_bytes()
        self.assertNotEqual(before, after)
        self.invoke('--work', identity, 'finalize')
        self.assertEqual(after, (export_root / exports.INDEX).read_bytes())
        self.assertNotIn('export_pending', WORK_CLI.read_json(receipt))
        episode = next(iter(WORK_CLI.read_json(export_root / exports.INDEX)['episodes'].values()))
        self.assertEqual(2, episode['version'])
        self.assertEqual({'video', 'cover'}, set(exports.episode_snapshot(episode)['current']))


    def test_generated_draft_acceptance_rechecks_all_entries_and_reselect_clears_state(self):
        WORK_CLI.account_service(self.root).put('account', 'main', {
            'name': 'Fixture', 'overrides': {'cover': {'mode': 'generated'}}})
        identity, work = self.new_work()
        variant = work / 'variants/main'
        draft = self.prepare_preview(work)
        document = work / 'WORK.md'
        header = document.read_text()
        state_path = variant / 'variant.yaml'
        pending = self.invoke('preview', 'register', str(draft))
        source = work / 'cover.png'
        document.write_text(header + '\n- 封面：`cover.png`\n')
        source.write_bytes(b'ready')
        before = state_path.read_bytes()
        self.assertIn('Generated covers changed', self.invoke('preview', 'accept', pending, expected=2))
        self.assertEqual(before, state_path.read_bytes())
        ready = self.invoke('preview', 'register', str(draft))
        self.assertNotEqual(pending, ready)
        meta = WORK_CLI.preview_metadata(variant / 'previews' / ready)
        self.assertEqual('ready', meta['generated_cover_status'])
        self.invoke('workflow', 'advance', 'draft', '--draft', ready, '--sha256', meta['snapshot_sha256'])
        accepted = WORK_CLI.read_json(state_path)
        self.assertEqual(meta['generated_covers'], accepted['accepted_generated_covers'])
        receipt = accepted['draft_acceptance']
        self.assertEqual('generated', receipt['cover_mode'])
        source.unlink()
        accepted['workflow_settings'] = {'human_confirmation': {'draft': False}}
        WORK_CLI.write_variant(variant, accepted)
        for _ in range(2):
            error = self.invoke('preview', 'register', str(draft), expected=2)
            self.assertIn('Generated cover registration is invalid', error)
            state = WORK_CLI.read_json(state_path)
            self.assertEqual('invalid', state['generated_cover_status'])
            self.assertEqual(receipt, state['draft_acceptance'])
            self.assertIn('cover_issue', state)
        self.assertEqual(3, len(list((variant / 'previews').glob('draft-v*'))))
        self.invoke('--work', identity, '--variant', variant.name, 'variant', 'reselect',
                    '--no-account', '--design', 'stage-light', '--apply')
        state = WORK_CLI.read_json(state_path)
        for field in ('generated_covers', 'generated_cover_status', 'accepted_generated_covers', 'draft_acceptance'):
            self.assertNotIn(field, state)
        self.assertEqual(meta, WORK_CLI.preview_metadata(variant / 'previews' / ready))

    def test_cover_export_eligibility_keeps_package_shelf_and_pending_receipts_intact(self):
        import exports

        identity, work = self.new_work()
        variant = work / 'variants/main'
        video = variant / 'final/final.mp4'
        video.parent.mkdir(exist_ok=True)
        video.write_bytes(b'video')
        document = work / 'WORK.md'
        document.write_text(document.read_text() + '\n- 封面：`cover.png`\n')
        (work / 'cover.png').write_bytes(b'cover')
        args = WORK_CLI.build_parser().parse_args(['--work', identity, 'cover', 'export'])

        def evidence():
            return {p: p.read_bytes() for parent in (variant / 'final', variant / '.runtime', self.root / 'exports')
                    for p in parent.rglob('*') if p.is_file()}

        for replay in (False, True):
            if replay:
                with (mock.patch.object(exports, 'reconcile_pending_place', side_effect=OSError('interrupted')),
                      self.assertRaisesRegex(WORK_CLI.HarnessError, 'interrupted')):
                    WORK_CLI.command_cover(self.root, args)
            before = evidence()
            with (mock.patch.dict(WORK_CLI.os.environ, {'HYPERFRAMES_AI_REVIEW': '1'}),
                  self.assertRaisesRegex(WORK_CLI.HarnessError, 'Review/test-work')):
                WORK_CLI.command_cover(self.root, args)
            self.assertEqual(before, evidence())
            self.update_frontmatter(document, purpose='test')
            with self.assertRaisesRegex(WORK_CLI.HarnessError, 'Review/test-work'):
                WORK_CLI.command_cover(self.root, args)
            self.assertEqual(before, evidence())
            self.update_frontmatter(document, purpose='standard')

    def test_package_update_restores_both_receipts_after_finalize_receipt_write_fails(self):
        _, work = self.new_work()
        draft = self.prepare_preview(work)
        self.invoke('preview', 'register', str(draft))
        self.invoke('preview', 'accept', 'draft-v001')
        final = self.root / 'fixture-final.mp4'
        final.write_bytes(b'encoded')
        self.invoke('finalize', str(final), '--qa-passed')
        variant = work / 'variants/main'
        paths = [variant / name for name in ('final/package.json', '.runtime/finalize.json', '.runtime/final-package.json')]
        before = [path.read_bytes() for path in paths]
        document = work / 'WORK.md'
        document.write_text(document.read_text() + '\n- 作品简介: new description\n')
        write_json = WORK_CLI.write_json

        def fail_finalize_receipt(path, value):
            if path == paths[1]:
                raise OSError('receipt interrupted')
            return write_json(path, value)

        with (mock.patch.object(WORK_CLI, 'write_json', side_effect=fail_finalize_receipt),
              self.assertRaisesRegex(OSError, 'receipt interrupted')):
            WORK_CLI.write_final_package(work, variant, {})
        self.assertEqual(before, [path.read_bytes() for path in paths])
        self.assertFalse((variant / 'final/简介.md').exists())
        new_package = WORK_CLI.write_final_package(work, variant, {})
        for path in paths[1:]:
            receipt = WORK_CLI.read_json(path)
            self.assertEqual(new_package, receipt['package'])
            self.assertEqual(WORK_CLI.file_sha256(paths[0]), receipt['package_sha256'])

    def test_recovery_refuses_invalid_kind_target_and_preserves_edited_new_member(self):
        _, work = self.new_work()
        variant = work / 'variants/main'
        document = work / 'WORK.md'
        document.write_text(document.read_text() + '\n- 封面：`new.png`\n')
        (work / 'new.png').write_bytes(b'new cover')
        journal = self.interrupt_package_before_commit(work, variant)
        prepared = journal / 'prepared.json'
        raw = WORK_CLI.read_json(prepared)
        invalid = {**raw, 'files': {**raw['files'], 'final/final.mp4': False}}
        _, invalid['temp_files'], invalid['temp_dirs'] = WORK_CLI._promotion_temp_plan(
            raw['tx_id'], invalid['files'], kind='package_update')
        WORK_CLI.write_json(prepared, invalid)
        with self.assertRaisesRegex(WORK_CLI.HarnessError, 'fixed targets'):
            WORK_CLI.recover_final_promotion(variant)
        self.assertFalse((journal / 'restored.json').exists())
        WORK_CLI.write_json(prepared, raw)
        target = variant / 'final/new.png'
        target.write_bytes(b'user edit')
        with self.assertRaisesRegex(WORK_CLI.HarnessError, 'New Final member differs'):
            WORK_CLI.recover_final_promotion(variant)
        self.assertEqual(b'user edit', target.read_bytes())
        self.assertFalse((journal / 'restored.json').exists())

    def test_recovery_still_restores_legacy_v1_journal(self):
        _, work = self.new_work()
        variant = work / 'variants/main'
        journal = variant / '.runtime/final-promotion'
        old_files = {name: name == 'variant.yaml' for name in WORK_CLI.FINAL_PROMOTION_FILES}
        before = (variant / 'variant.yaml').read_bytes()
        journal.mkdir(parents=True)
        (journal / 'variant.yaml').write_bytes(before)
        WORK_CLI.write_json(journal / 'prepared.json', old_files)
        (variant / 'variant.yaml').write_text('{}')
        WORK_CLI.recover_final_promotion(variant)
        self.assertEqual(before, (variant / 'variant.yaml').read_bytes())
        self.assertTrue((journal / 'restored.json').is_file())


    def test_shrinking_a_package_preserves_manually_edited_members(self):
        _, work = self.new_work()
        variant = work / 'variants/main'
        doc = work / 'WORK.md'
        header = doc.read_text()
        doc.write_text(header + '\n- 封面：`cover.png`\n- 作品简介：old description\n')
        (work / 'cover.png').write_bytes(b'old cover')
        WORK_CLI.write_final_package(work, variant, {})
        final = variant / 'final'
        changes = {'cover.png': b'edited cover', '简介.md': b'edited description'}
        for name, data in changes.items():
            (final / name).write_bytes(data)
        with self.assertRaisesRegex(WORK_CLI.HarnessError, 'name collision'):
            WORK_CLI.write_final_package(work, variant, {})
        doc.write_text(header)
        package = WORK_CLI.write_final_package(work, variant, {})
        self.assertEqual(['cover', 'description'], package['missing'])
        self.assertEqual(changes, {name: (final / name).read_bytes() for name in changes})

    def test_history_staging_link_is_rejected_before_restoring_interrupted_copy(self):
        _, work = self.new_work()
        variant = work / 'variants/main'
        final = variant / 'final'
        final.mkdir(exist_ok=True)
        video = final / 'final.mp4'
        video.write_bytes(b'old video')
        staged = WORK_CLI.stage_delivery_package(work, variant, {})
        fixed = WORK_CLI.V2_FIXED_FILES['finalize']['required']
        staging = None

        def interrupt_copy(source, target):
            target.write_bytes(b'partial copy')
            (target.parent / 'link').symlink_to(video)
            raise OSError('history copy interrupted')

        with mock.patch.object(WORK_CLI.shutil, 'copy2', side_effect=interrupt_copy):
            with self.assertRaisesRegex(WORK_CLI.HarnessError, 'Linked Final promotion entry'):
                with WORK_CLI._final_promotion(variant, staged, kind='finalize', fixed=fixed,
                                               final_digest='a' * 64) as (_, dirs):
                    staging = variant / dirs[0]
                    WORK_CLI.preserve_final_history(final, staging_dir=staging)
        self.assertIsNotNone(staging)
        self.assertEqual(b'old video', video.read_bytes())
        self.assertEqual(b'partial copy', (staging / 'final.mp4').read_bytes())
        (staging / 'link').unlink()
        WORK_CLI.recover_final_promotion(variant)
        self.assertFalse(staging.exists())
        self.assertEqual(b'old video', video.read_bytes())


if __name__ == "__main__":
    unittest.main()
