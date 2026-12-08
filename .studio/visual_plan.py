"""Read-only layout samples and executable Visual Plans."""

from functools import partial
from html.parser import HTMLParser
from html import escape
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import hashlib
import json
import math
import os
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit

from dependency_scan import DependencyScanError, references


class VisualPlanError(ValueError):
    pass


SCENE_ID = re.compile(r"S[0-9]+[A-Z]*")
PLAN_FORMAT = '3.5.2'


CUE_KEYS = {'token', 'nth', 'within', 'edge', 'anchor'}
ANCHOR_ID = re.compile(r'P[0-9]+')
ANCHOR_CUE = re.compile(r'(P[0-9]+)(?:「(.+?)」(?:#([1-9][0-9]*))?)?')


def plan_cue(value):
    """A Plan cue cell as a cue query: JSON, `Pxxx「词」#n`, `Pxxx「词」`, `Pxxx`, `词#n` or `词`."""
    if value.strip().startswith('{'):
        try:
            query = json.loads(value)
            if not isinstance(query, dict) or set(query) - CUE_KEYS:
                raise ValueError('expected cue query')
            anchor, token = query.get('anchor'), query.get('token')
            if anchor is not None and (not isinstance(anchor, str) or not ANCHOR_ID.fullmatch(anchor)):
                raise ValueError('expected Script Anchor')
            if (token is not None or anchor is None) and (not isinstance(token, str) or not token.strip()):
                raise ValueError('expected cue token')
            if token is None and 'nth' in query:
                raise ValueError('nth requires a token')
            return query
        except ValueError as error:
            raise VisualPlanError(f'invalid cue query: {value}') from error
    match = ANCHOR_CUE.fullmatch(value.strip())
    if match:
        query = {'anchor': match[1]}
        if match[2] is not None:
            query['token'] = match[2]
        if match[3] is not None:
            query['nth'] = int(match[3])
        return query
    match = re.fullmatch(r'(.+?)#([1-9][0-9]*)', value.strip())
    return {'token': match[1], 'nth': int(match[2])} if match else {'token': value.strip()}


def anchor_queries(plan_text):
    """Every Plan cue that queries a Script Anchor, which tools without anchor support cannot read.

    A light, read-only walk over the cue columns (event rows, exception rows and storyboard
    rows), independent of line or card validation, so it also works on old snapshots.
    Raises VisualPlanError when the front matter or a JSON cue cannot be parsed."""
    metadata = re.match(r'\A---\s*\n(.*?)\n---(?:\n|$)', plan_text, re.S)
    if metadata:
        try:
            json.loads(metadata[1])
        except ValueError as error:
            raise VisualPlanError(f'invalid Plan front matter: {error}') from error
    found, section = [], None
    for match in markdown_structure_lines(plan_text):
        line = match[0]
        if re.match(r' {0,3}(`{3,}|~{3,})', line):
            continue
        heading = re.match(r'^## (.*)$', line)
        if heading:
            section = heading[1].strip()
            continue
        if not line.lstrip().startswith('|') or section is None:
            continue
        cells = [cell.strip() for cell in re.split(r'(?<!\\)\|', line.strip().strip('|'))]
        scene = re.match(r'(S[0-9]+[A-Z]*)(?:\s|$)', section)
        if section == '分镜表':
            row = re.fullmatch(r'(S[0-9]+[A-Z]*)·[AB][1-9][0-9]*', cells[0])
            columns = [(row[1], 'segment', cells[1])] if row and len(cells) == 7 else []
        elif scene and cells[0] == '例外' and len(cells) == 5:
            columns = [(scene[1], 'start_cue', cells[1]), (scene[1], 'end_cue', cells[2])]
        elif scene and len(cells) == 4 and cells[1] in {'2', '3', '4'}:
            columns = [(scene[1], 'event', cells[0])]
        else:
            columns = []
        for sid, column, cell in columns:
            if not cell:
                continue
            query = plan_cue(cell)
            if 'anchor' in query:
                found.append({'scene': sid, 'column': column, 'query': query})
    return found


def plan_source(value):
    return f'SCRIPT.md#{value}' if re.fullmatch(r'P[0-9]+', value) else value


class Composition(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.nodes = []
        self.feed(text)

    def handle_starttag(self, tag, attrs):
        self.nodes.append((tag, dict(attrs)))


def markdown_structure_lines(text):
    """Yield structural lines and fence boundaries with offsets into the source."""
    fence = None
    for match in re.finditer(r'^.*$', text, re.M):
        marker = re.match(r'^ {0,3}(`{3,}|~{3,})(.*)$', match[0])
        if fence:
            if marker and marker[1][0] == fence[0] and len(marker[1]) >= len(fence) and not marker[2].strip():
                fence = None
                yield match
            continue
        if marker:
            fence = marker[1]
            yield match
            continue
        yield match


def parse_scene_blocks(text, language, *, required=True):
    headings = [m for m in markdown_structure_lines(text) if re.match(r'^## ', m[0])]
    result, seen = {}, set()
    for index, heading in enumerate(headings):
        match = re.fullmatch(r'## (S[0-9]+[A-Z]*)(?:\s+.*)?', heading[0])
        if not match:
            continue
        scene = match[1]
        if scene in seen:
            raise ValueError(f'{scene}: duplicate_scene')
        seen.add(scene)
        end = headings[index + 1].start() if index + 1 < len(headings) else len(text)
        blocks, fence, lines = [], None, []
        for line in text[heading.end():end].splitlines():
            marker = re.fullmatch(r' {0,3}(`{3,}|~{3,})(.*)', line)
            if fence:
                if marker and marker[1][0] == fence[0][0] and len(marker[1]) >= len(fence[0]) and not marker[2].strip():
                    if fence[1] == language:
                        blocks.append(json.loads('\n'.join(lines)))
                    fence = None
                else:
                    lines.append(line)
            elif marker:
                fence, lines = (marker[1], marker[2].strip()), []
        if len(blocks) > 1 or required and not blocks or fence and fence[1] == language:
            raise ValueError(f'{scene}: expected_one_{language.replace("-", "_")}')
        if blocks:
            result[scene] = blocks[0]
    if required and not result:
        raise ValueError('missing_' + language.replace('-', '_'))
    return result


def plan_scene_rows(plan_text):
    """Parse Scene-local design only; overview tables are never design authority."""
    metadata = re.match(r'\A---\s*\n(.*?)\n---(?:\n|$)', plan_text, re.S)
    try:
        meta = json.loads(metadata[1]) if metadata else {}
        supported = meta.get('plan_format') in (PLAN_FORMAT, '3.7.0')
    except (ValueError, AttributeError):
        supported = False
    if not supported:
        raise VisualPlanError(f'Animation Plan 格式不支持: expected plan_format {PLAN_FORMAT}')
    product_line = meta.get('line') or {}
    if not isinstance(product_line, dict):
        raise VisualPlanError('Invalid frozen product line')
    if meta.get('mode') == 'card' or product_line.get('id') == 'card':
        raise VisualPlanError('Unsupported retired card Plan; adopt a supported line')
    modern = meta.get('plan_format') == '3.7.0'
    import lines
    english = lines.has_check(meta, 'english')
    rows, information = {}, {}
    screen_count = 0
    for match in markdown_structure_lines(plan_text):
        if re.fullmatch(r' {0,3}(?:`{3,}|~{3,})screen\s*', match[0]):
            screen_count += 1
        if re.match(r' {0,3}(?:`{3,}|~{3,})card\b', match[0]):
            raise VisualPlanError('Unsupported retired card Plan block; adopt a supported line')
        if re.fullmatch(r' {0,3}(?:`{3,}|~{3,})english-plan\s*', match[0]) and not english:
            raise VisualPlanError('english-plan blocks require the english line')
        cells = {cell.strip() for cell in match[0].strip().strip('|').split('|')}
        if match[0].lstrip().startswith('|') and cells.intersection({'实际表达', '使用信息 ID', '信息 ID', '原 Scene ID'}):
            raise VisualPlanError('Animation Plan 格式不支持: legacy design tables')
    headings = [m for m in markdown_structure_lines(plan_text) if re.match(r'^## ', m[0])]
    for index, heading in enumerate(headings):
        identity = re.fullmatch(r'## (S[0-9]+[A-Z]*)(?:\s+.*)?', heading[0])
        if not identity:
            continue
        sid = identity[1]
        if sid in rows:
            raise VisualPlanError(f"Duplicate Plan Scene ID: {sid}")
        end = headings[index + 1].start() if index + 1 < len(headings) else len(plan_text)
        body = plan_text[heading.end():end]
        row = {'Scene': sid, 'body': body, 'screens': {}, 'events': [], 'exceptions': []}
        current, fence, collected = None, None, []
        for line in body.splitlines():
            marker = re.fullmatch(r' {0,3}(`{3,}|~{3,})(.*)', line)
            if fence:
                if marker and marker[1][0] == fence[0][0] and len(marker[1]) >= len(fence[0]) and not marker[2].strip():
                    kind = fence[1]
                    if kind == 'screen':
                        if not current or current in information:
                            raise VisualPlanError(f"{sid}: screen needs a unique ### I<number> heading")
                        value = {'实际表达': '\n'.join(collected), '信息 ID / 来源': plan_source(source)}
                        information[current] = value
                        row['screens'][current] = value
                    elif kind == 'rhythm':
                        raise VisualPlanError('Animation Plan 格式不支持: use an event table, not rhythm JSON')
                    fence, collected = None, []
                else:
                    collected.append(line)
                continue
            if marker:
                fence = (marker[1], marker[2].strip())
                continue
            info = re.fullmatch(r'### (I[0-9]+)(?:\s+.*)?', line)
            if line.startswith('### '):
                current = info[1] if info else None
                source = line.partition('·')[2].strip() or current or ''
            origin = re.match(r'\*\*来源[:：]\*\*\s*(.*)', line)
            if origin and current:
                source = origin[1]
            if line.lstrip().startswith('|'):
                cells = [cell.strip() for cell in re.split(r'(?<!\\)\|', line.strip().strip('|'))]
                if cells[0] == '例外':
                    if len(cells) != 5 or cells[3] not in {'pause', 'talking_head'} or not all(cells[1:]):
                        raise VisualPlanError(f'{sid}: invalid event exception row')
                    row['exceptions'].append(dict(start_cue=plan_cue(cells[1]), end_cue=plan_cue(cells[2]), kind=cells[3], reason=cells[4]))
                elif cells[0] not in {'cue', 'Cue'} and not all(re.fullmatch(r':?-+:?', cell) for cell in cells):
                    if len(cells) != 4 or cells[1] not in {'2', '3', '4'} or not cells[0] or not cells[3]:
                        raise VisualPlanError(f'{sid}: event row requires cue | layer (2/3/4) | target | change')
                    if modern:
                        raise VisualPlanError(f'{sid}: new Plan uses exception rows, not an event table')
                    row['events'].append(dict(cue=plan_cue(cells[0]), layer=int(cells[1]), target=cells[2], change=cells[3]))
        if fence:
            raise VisualPlanError(f'{sid}: unclosed {fence[1]} fence')
        row['信息 ID'] = ', '.join(row['screens'])
        rows[sid] = row
    if not rows:
        raise VisualPlanError("Animation Plan 格式不支持: expected Scene sections (## S01) with embedded screen blocks")
    if screen_count != len(information):
        raise VisualPlanError('Animation Plan 格式不支持: screen blocks must belong to a Scene section')
    for sid, row in rows.items():
        refs = [m[1] for line in markdown_structure_lines(row['body'])
                if (m := re.fullmatch(r'\*\*延续信息[:：]\*\*\s*(.*)', line[0]))]
        for identity in re.findall(r'\b[A-Za-z][A-Za-z0-9_-]*\b', ' '.join(refs)):
            if identity not in information:
                raise VisualPlanError(f'{sid}: unknown continuation information ID {identity}')
            row['screens'][identity] = information[identity]
        row['信息 ID'] = ', '.join(row['screens'])
    if english:
        import english_plan
        try:
            teaching = english_plan.parse_plan(plan_text)
        except ValueError as error:
            raise VisualPlanError(str(error)) from error
        for sid, lesson in teaching.items():
            row = rows[sid]
            row['english_plan'] = lesson
            for event in lesson['cues']:
                if event['target'] not in row['screens']:
                    raise VisualPlanError(f"{sid}: english_unknown_screen: {event['target']}")
                row['events'].append({'cue': event['cue'], 'layer': 4, 'target': event['target'],
                                      'change': 'english_' + event['action'], 'derived': True})
            for recall in lesson['recall']:
                if recall['target'] not in row['screens']:
                    raise VisualPlanError(f"{sid}: english_unknown_screen: {recall['target']}")
                row['exceptions'].append({'start_cue': recall['start_cue'], 'end_cue': recall['end_cue'],
                                           'kind': 'pause', 'reason': recall['prompt']})
                for cue, action in ((recall['start_cue'], 'hide'), (recall['end_cue'], 'answer')):
                    row['events'].append({'cue': cue, 'layer': 4, 'target': recall['target'],
                                          'change': 'english_' + action, 'derived': True})
    if modern:
        import director_plan
        try:
            direction = director_plan.parse(plan_text, meta, rows)
        except ValueError as error:
            raise VisualPlanError(str(error)) from error
        if direction['findings']:
            raise VisualPlanError(json.dumps(direction['findings'], ensure_ascii=False))
        for sid, row in rows.items():
            row['segments'] = direction['segments'][sid]
            row['brief'] = direction['brief']
            row['plan_format'] = '3.7.0'
    return rows


def reference_projection(plan_text):
    return [{"id": sid, "source": "", "intent": row} for sid, row in plan_scene_rows(plan_text).items()]


def scene_projection(project, plan_text, scene_ids=None):
    """Timing comes from executable HTML; intent comes from Scene sections."""
    rows = plan_scene_rows(plan_text)
    if scene_ids is not None:
        if len(scene_ids) != 1 or scene_ids[0] not in rows:
            raise VisualPlanError("Scene reference requires exactly one existing Plan Scene ID")
        rows = {scene_ids[0]: rows[scene_ids[0]]}
    scenes = []
    for _, attrs in Composition((project / "index.html").read_text(encoding="utf-8")).nodes:
        scene_id = attrs.get("data-scene-id", attrs.get("id", ""))
        if not SCENE_ID.fullmatch(scene_id):
            continue
        try:
            start, duration = float(attrs["data-start"]), float(attrs["data-duration"])
            reading = start + float(attrs.get("data-reading-time", str(duration / 2)))
            if not all(math.isfinite(n) for n in (start, duration, reading)) or start < 0 or duration <= 0 or not start <= reading <= start + duration:
                raise ValueError()
        except (KeyError, ValueError):
            raise VisualPlanError(f"{scene_id} needs finite data-start/data-duration and local data-reading-time")
        scenes.append({"id": scene_id, "start": start, "duration": duration, "reading": reading,
                       "intent": rows.get(scene_id, {}), "source": attrs.get("data-composition-src", "index.html")})
    ids = [s["id"] for s in scenes]
    if not rows or set(ids) != set(rows) or len(ids) != len(set(ids)):
        raise VisualPlanError("Plan Scene sections and index.html timed Scene IDs must match exactly")
    return sorted(scenes, key=lambda scene: scene["start"])


def layout_projection(project, plan_text, scene_ids):
    rows = set(plan_scene_rows(plan_text))
    nodes = Composition((project / "index.html").read_text(encoding="utf-8")).nodes
    ids = {a.get("data-scene-id", a.get("id")) for _, a in nodes}
    if not scene_ids or len(set(scene_ids)) != len(scene_ids) or set(scene_ids) - rows or not set(scene_ids).intersection(ids):
        raise VisualPlanError("Layout sample needs unique Plan --scene IDs and at least one demonstrated Scene in HTML")
    canvases = [a for _, a in nodes if "data-width" in a and "data-height" in a]
    if not canvases or any(not a[k].isdigit() or not 0 < int(a[k]) <= 16384 for a in canvases for k in ("data-width", "data-height")):
        raise VisualPlanError("Layout sample needs a positive data-width/data-height canvas")
    return [{"id": sid, "source": "index.html"} for sid in scene_ids]


def validate_dependencies(project, *, layout=False, entry="index.html", check_path=None):
    """Check closure using HTML document bases, or project-root hosting for JS entries.

    Dynamic loads and nonstandard embedding still require runtime restrictions/QA.
    """
    project = project.resolve()
    visited = set()
    scanned = set()
    dynamic_loads = set()

    def visit(path, document_base=None):
        if check_path is not None:
            check_path(path)
        if layout and any(p.is_symlink() for p in (path, *path.parents) if p.is_relative_to(project)):
            raise VisualPlanError(f"Layout dependency cannot be a symlink: {path}")
        path = path.resolve()
        if not path.is_relative_to(project) or not path.is_file():
            raise VisualPlanError(f"Dependency is missing or outside snapshot: {path}")
        document_base = path.parent if path.suffix in {".html", ".htm"} else document_base or project
        context = (path, document_base)
        if context in scanned:
            return
        scanned.add(context)
        visited.add(path)
        if path.suffix not in {".html", ".htm", ".css", ".js", ".mjs"}:
            return
        text = path.read_text(encoding="utf-8")
        if path.suffix in {".html", ".htm"}:
            for tag, attrs in Composition(text).nodes:
                if layout and (tag in {"audio", "video", "iframe", "object", "embed", "hyperframes-player"}
                               or "data-composition-src" in attrs or "data-card-source" in attrs):
                    raise VisualPlanError("Layout samples use semantic placeholders, not media or compositions")
                if layout and ("srcset" in attrs or "imagesrcset" in attrs):
                    raise VisualPlanError("Layout samples use a single local src, not responsive image candidates")
        try:
            refs, dynamic = references(text, path.suffix)
        except DependencyScanError as error:
            raise VisualPlanError(f"{path.name}: {error}") from error
        if dynamic:
            dynamic_loads.add(path.relative_to(project).as_posix())
        for reference in refs:
            ref = reference["value"]
            if reference["kind"] in {"import", "executable"} and urlsplit(ref).scheme.lower() in {"data", "blob"}:
                raise VisualPlanError(f"Opaque executable dependency in {path.name}: {ref}")
            if ref.startswith(("#", "data:", "blob:")):
                continue
            parsed = urlsplit(ref)
            if parsed.scheme or parsed.netloc or ref.startswith("/"):
                raise VisualPlanError(f"Non-local dependency in {path.name}: {ref}")
            base = document_base if reference["kind"] == "fetch" else path.parent
            visit(base / unquote(parsed.path), document_base)

    visit(project / entry)
    if dynamic_loads:
        declared = False
        for filename, key in (("project-config.json", "snapshot_dependencies"), ("asset.json", "dependencies")):
            metadata_path = project / filename
            if not metadata_path.is_file():
                continue
            visit(metadata_path)
            try:
                metadata = json.loads(metadata_path.read_text(encoding="utf-8-sig"))
                entries = metadata.get(key) if isinstance(metadata, dict) else None
            except ValueError as error:
                raise VisualPlanError(f"Invalid dependency declaration: {filename}") from error
            if entries is None:
                continue
            if not isinstance(entries, list) or not all(isinstance(ref, str) and ref for ref in entries):
                raise VisualPlanError(f"{filename}: {key} must be a list of local files")
            declared = True
            for ref in entries:
                if Path(ref).is_absolute() or ".." in Path(ref).parts or "\\" in ref or ":" in ref:
                    raise VisualPlanError(f"Non-local declared dependency: {ref}")
                visit(project / ref)
        if not declared:
            raise VisualPlanError("Dynamic import/fetch requires explicit snapshot_dependencies or asset dependencies: "
                                  + ", ".join(sorted(dynamic_loads)) + "; runtime network restrictions and QA remain required")
    return sorted(p.relative_to(project).as_posix() for p in visited)


def source_changes(before, after):
    def files(root):
        result = {}
        for path in root.rglob("*"):
            if path.is_file():
                with path.open("rb") as stream:
                    result[path.relative_to(root).as_posix()] = hashlib.file_digest(stream, "sha256").hexdigest()
        return result
    a, b = files(before), files(after)
    return [name for name in sorted(a.keys() | b.keys()) if a.get(name) != b.get(name)]


def serve(preview, hf_dist=None, port=0, review=None, *, layout=False):
    scripts = {} if layout else {name: Path(hf_dist).resolve() / name for name in ("hyperframes-player.global.js", "hyperframe.runtime.iife.js")}
    if not all(p.is_file() for p in scripts.values()):
        raise VisualPlanError("--hyperframes-dist must contain the installed player and runtime bundles")
    if layout:
        data = json.loads((preview / "visual-plan.json").read_text(encoding="utf-8"))
        scope = escape(" / ".join(s["id"] for s in data["scenes"]))
        page = (f'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
                f'<title>布局样段 {scope}</title><style>body{{margin:0;font:16px system-ui;letter-spacing:0}}'
                'header{padding:12px;overflow-wrap:anywhere}iframe{display:block;width:100%;height:calc(100dvh - 90px);border:0}</style>'
                f'<header>布局样段 | {scope} | 动效与媒体尚未实现<br>'
                f'{escape(preview.name)} | {"Review | " if review else ""}生产播放与渲染尚未验证</header>'
                '<iframe title="静态布局样段" sandbox="allow-scripts allow-same-origin" src="source-snapshot/index.html"></iframe></html>').encode()
    else:
        page = Path(__file__).with_name("visual_plan.html").read_bytes()

    class Handler(SimpleHTTPRequestHandler):
        def send_head(self):
            target = Path(self.translate_path(self.path)).resolve()
            if not target.is_relative_to(preview.resolve()):
                self.send_error(403)
                return None
            header = self.headers.get("Range")
            if not header or not target.is_file():
                return super().send_head()
            match = re.fullmatch(r"bytes=(\d*)-(\d*)", header)
            size = target.stat().st_size
            if not match or not any(match.groups()) or size == 0:
                self.send_error(416)
                return None
            first, last = match.groups()
            start = int(first) if first else max(0, size - int(last))
            end = min(int(last), size - 1) if first and last else size - 1
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return None
            stream = target.open("rb")
            stream.seek(start)
            self.remaining = end - start + 1
            self.send_response(206)
            self.send_header("Content-Type", self.guess_type(str(target)))
            self.send_header("Content-Length", str(self.remaining))
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.end_headers()
            return stream

        def copyfile(self, source, outputfile):
            try:
                if not hasattr(self, "remaining"):
                    return super().copyfile(source, outputfile)
                while self.remaining:
                    chunk = source.read(min(self.remaining, 1024 * 1024))
                    if not chunk:
                        break
                    outputfile.write(chunk)
                    self.remaining -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass  # A new media seek can cancel the previous byte range.

        def do_GET(self):
            name = urlsplit(self.path).path
            if name == "/":
                content, kind = page, "text/html; charset=utf-8"
            elif name == "/session.json":
                content = json.dumps({"review": os.environ.get("HYPERFRAMES_AI_REVIEW") == "1",
                                      "version": os.environ.get("HYPERFRAMES_AI_VERSION", "development"),
                                      "candidate": review}).encode()
                kind = "application/json"
            elif name.removeprefix("/hf/") in scripts and name.startswith("/hf/"):
                content, kind = scripts[name.removeprefix("/hf/")].read_bytes(), "text/javascript"
            else:
                target = Path(self.translate_path(self.path)).resolve()
                if not target.is_relative_to(preview.resolve()):
                    self.send_error(403)
                    return
                return super().do_GET()
            self.send_response(200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            self.send_header("Accept-Ranges", "bytes")
            policy = "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob:"
            if layout:
                policy = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src 'none'; connect-src 'none'; object-src 'none'"
            self.send_header("Content-Security-Policy", policy)
            super().end_headers()

    with ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=str(preview))) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


# --------------------------------------------------------------------------- #
# Rollback pre-scan (read-only): what an older tool could not read or would accept unsafely.
# --------------------------------------------------------------------------- #

ROLLBACK_KINDS = ('anchor', 'new_card_fields', 'module_texts_v2', 'generated_covers', 'legacy_canvas_drafts', 'final_promotion')


def _new_card_fields(value, key=None):
    """Card/lock fields older tools reject: capabilities.storyboard and text density thresholds."""
    found = []
    if isinstance(value, dict):
        if key == 'capabilities' and 'storyboard' in value:
            found.append('capabilities.storyboard')
        if key == 'thresholds':
            found.extend('thresholds.' + name for name in ('max_screen_texts', 'max_chars_per_text') if name in value)
        for child, item in value.items():
            found.extend(_new_card_fields(item, child))
    elif isinstance(value, list):
        for item in value:
            found.extend(_new_card_fields(item, key))
    return sorted(set(found))


def _generated_cover_fields(value, key=None):
    """Generated-cover records in cards, Variant state or Draft metadata."""
    found = []
    if isinstance(value, dict):
        if (key == 'cover' and 'mode' in value
                or isinstance(value.get('fields'), list) and 'cover.mode' in value['fields']):
            found.append('cover.mode')
        for name in ('generated_covers', 'accepted_generated_covers', 'cover_mode', 'cover.mode'):
            if name in value:
                found.append(name)
        for child, item in value.items():
            found.extend(_generated_cover_fields(item, child))
    elif isinstance(value, list):
        for item in value:
            found.extend(_generated_cover_fields(item, key))
    return sorted(set(found))


def _candidate_user_root(root, config):
    """The configured user card root before its guard and any is_dir() filtering, so dangling links stay visible."""
    import designs
    base = designs.repository(root)
    data = designs.load_config(base, config)
    value = data.get('design_root')
    if value is None:
        work_root = os.environ.get('HYPERFRAMES_AI_WORK_ROOT') or data.get('work_root')
        if work_root is None:
            return None
        if not isinstance(work_root, str) or not Path(work_root).is_absolute():
            raise designs.DesignError('work_root requires an absolute path')
        directory = Path(work_root) / 'asset-library' / 'designs'
    else:
        if not isinstance(value, str) or not Path(value).is_absolute():
            raise designs.DesignError('design_root requires an absolute path')
        directory = Path(value)
    return directory, base, data


def _lstat_path_chain(base, parts):
    """Inspect each lexical component before traversing it."""
    import stat
    from storage import _is_reparse_or_link

    path = base
    for index, part in enumerate(parts):
        path /= part
        try:
            info = os.lstat(path)
        except FileNotFoundError:
            return None, None
        if _is_reparse_or_link(info):
            raise OSError(0, 'Linked rollback scan path', str(path))
        if index < len(parts) - 1 and not stat.S_ISDIR(info.st_mode):
            raise OSError(0, 'Rollback scan parent is not a directory', str(path))
    return path, info


def rollback_scan(root, config=None):
    """Read-only Phase A pre-scan. Any hit or error means Phase B; every hit names its source."""
    import designs
    import module_texts
    import stat
    import storage
    result = {kind: [] for kind in ROLLBACK_KINDS}
    result['errors'] = []

    def error(path, message, **extra):
        result['errors'].append({'path': str(path), 'error': str(message), **extra})

    def checked(base, relative, *, directory=False, **extra):
        try:
            path, info = _lstat_path_chain(base, Path(relative).parts)
            if info is None:
                return None
            valid = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode) and info.st_nlink == 1
            if valid:
                return path
            error(path, 'Expected an unlinked directory' if directory else 'Expected an unlinked regular file', **extra)
        except OSError as problem:
            path = problem.filename or str(base / relative)
            if not any(entry['path'] == str(path) for entry in result['errors']):
                error(path, problem, **extra)
        return None

    def read_object(path, **extra):
        """A JSON object, or None after recording why the file is unreadable or not an object."""
        try:
            value = json.loads(Path(path).read_text(encoding='utf-8'))
        except (OSError, ValueError) as problem:
            error(path, problem, **extra)
            return None
        if not isinstance(value, dict):
            error(path, f'Expected a JSON object, found {type(value).__name__}', **extra)
            return None
        return value

    def listing(directory, **extra):
        """Sorted children; a missing directory is empty, an unreadable one is an error."""
        try:
            return sorted(Path(directory).iterdir())
        except FileNotFoundError:
            return []
        except OSError as problem:
            error(directory, problem, **extra)
            return []

    def card_fields(value, path, **extra):
        for field in _new_card_fields(value):
            result['new_card_fields'].append({'path': str(path), 'field': field, **extra})
        for field in _generated_cover_fields(value):
            result['generated_covers'].append({'path': str(path), 'field': field, **extra})

    def plan_anchors(path, **extra):
        try:
            queries = anchor_queries(Path(path).read_text(encoding='utf-8'))
        except (OSError, ValueError) as problem:
            error(path, problem, **extra)
            return
        for item in queries:
            result['anchor'].append({'path': str(path), **item, **extra})

    # Card roots: built-in and configured user root, checked before reading, links never followed.
    candidates = [designs.builtin_root(root)]
    try:
        configured = _candidate_user_root(root, config)
    except (designs.DesignError, OSError, ValueError) as problem:
        error('design_root', problem)
        configured = None
    if configured is not None:
        user, base, data = configured
        try:
            designs._guard_user_root(base, user, data)
            candidates.append(user)
        except (designs.DesignError, OSError, ValueError) as problem:
            error(user, problem)
    seen = {}
    for card_root in candidates:
        try:
            info = os.lstat(card_root)
        except FileNotFoundError:
            continue
        except OSError as problem:
            error(card_root, problem)
            continue
        if storage._is_reparse_or_link(info):
            error(card_root, 'Linked design root')
            continue
        if not stat.S_ISDIR(info.st_mode):
            error(card_root, 'Design root is not a directory')
            continue
        try:
            entries = sorted(os.scandir(card_root), key=lambda item: item.name)
        except OSError as problem:
            error(card_root, problem)
            continue
        for entry in entries:
            card_dir = Path(entry.path)
            try:
                info = entry.stat(follow_symlinks=False)
            except OSError as problem:
                error(card_dir, problem)
                continue
            if storage._is_reparse_or_link(info):
                error(card_dir, 'Linked design card')
                continue
            if not stat.S_ISDIR(info.st_mode):
                continue
            path = card_dir / 'design.json'
            try:
                info = os.lstat(path)
            except FileNotFoundError:
                continue
            if storage._is_reparse_or_link(info) or not stat.S_ISREG(info.st_mode) or info.st_nlink > 1:
                error(path, 'Linked or irregular design card')
                continue
            if not designs.IDENTITY.fullmatch(entry.name):
                error(card_dir, f'Invalid design identity: {entry.name!r}')
                continue
            if entry.name in seen:
                error(card_dir, f'Duplicate design id {entry.name!r}: {seen[entry.name]} and {card_dir}')
                continue
            seen[entry.name] = card_dir
            card = read_object(path, card=entry.name)
            if card is not None:
                card_fields(card, path, card=entry.name)

    import work as work_cli

    def scan_variant(work, variant):
        where = {'work': work.name, 'variant': variant.name}
        for relative in (work_cli.PROMOTION_JOURNAL + '/prepared.json', work_cli.FINALIZE_RECEIPT, work_cli.PACKAGE_RECEIPT):
            path = checked(variant, relative, **where)
            if path is None:
                continue
            try:
                raw, _ = work_cli._read_final_record(variant, relative)
                if relative.endswith('prepared.json'):
                    v1 = set(raw) == set(work_cli.FINAL_PROMOTION_FILES) and all(type(value) is bool for value in raw.values())
                    if v1:
                        continue
                    if raw.get('schema_version') != 2:
                        raise ValueError('Invalid Final promotion journal')
                elif relative == work_cli.FINALIZE_RECEIPT:
                    if raw.get('state') != 'promoted' or not {'package', 'package_sha256', 'export_pending'} & raw.keys():
                        continue
                elif not raw.get('export_pending'):
                    continue
                result['final_promotion'].append({'path': str(path), **where})
            except (OSError, ValueError, TypeError) as problem:
                error(path, problem, **where)
        state_path = checked(variant, 'variant.yaml', **where)
        state = read_object(state_path, **where) if state_path else None
        if state is None:
            return
        card_fields(state, state_path, **where)
        receipt = state.get('design_files')
        if receipt is not None:
            if not isinstance(receipt, dict) or not isinstance(receipt.get('path'), str) or not receipt['path']:
                error(variant / 'variant.yaml', 'design_files needs a non-empty path', **where)
            else:
                frozen = read_object(variant / receipt['path'] / 'card' / 'design.json', **where)
                if frozen is not None:
                    card_fields(frozen, variant / receipt['path'] / 'card' / 'design.json', **where)
        if (variant / 'ANIMATION_PLAN.md').is_file():
            plan_anchors(variant / 'ANIMATION_PLAN.md', **where)
        previews = variant / 'previews'
        for preview in listing(previews, **where):
            purpose = re.fullmatch(r'(plan|draft)-v[0-9]{3}', preview.name)
            at = {**where, 'draft': preview.name}
            try:
                if purpose and preview.is_dir():
                    scan_preview(preview, purpose, state, at)
            except Exception as problem:  # any unreadable or malformed record means Phase B, never a crash
                error(preview, f'{type(problem).__name__}: {problem}', **at)

    def scan_preview(preview, purpose, state, at):
        try:
            metadata = work_cli.read_frontmatter(preview / 'preview.md')
        except (work_cli.HarnessError, OSError, ValueError) as problem:
            error(preview / 'preview.md', problem, **at)
            return
        if not isinstance(metadata, dict):
            error(preview / 'preview.md', 'Preview metadata is not an object', **at)
            return
        card_fields(metadata, preview / 'preview.md', **at)
        if (preview / 'ANIMATION_PLAN.md').is_file():
            plan_anchors(preview / 'ANIMATION_PLAN.md', **at)
        for frozen_card in (preview / 'design-snapshot' / 'card' / 'design.json',):
            if frozen_card.is_file():
                card = read_object(frozen_card, **at)
                if card is not None:
                    card_fields(card, frozen_card, **at)
        snapshot = preview / 'source-snapshot'
        if (snapshot / 'appearance-lock.json').is_file():
            lock = read_object(snapshot / 'appearance-lock.json', **at)
            if lock is not None:
                card_fields(lock, snapshot / 'appearance-lock.json', **at)
        if purpose[1] != 'draft':
            return
        version = metadata.get('module_texts_version')
        if isinstance(version, int) and version >= 2:
            result['module_texts_v2'].append({'path': str(preview), **at})
        if (version in (None, 1) and metadata.get('module_texts_rules') != module_texts.RULES
                and preview.name != state.get('accepted_preview') and snapshot.is_dir()):
            try:
                # The question is what the previous tool would do: its own lock reading, which fails on any
                # damaged lock. A damaged lock is therefore an error here, never a silent "not legacy".
                if (snapshot / 'COMPONENT_LOCK.json').is_file():
                    module_texts._components(snapshot / 'COMPONENT_LOCK.json')
                legacy = (module_texts.has_canvas_source(snapshot)
                          and not module_texts._rollback_needs_inventory_v1(snapshot))
            except (OSError, ValueError, KeyError, TypeError, AttributeError) as problem:
                error(snapshot, f'{type(problem).__name__}: {problem}', **at)
                return
            if legacy:
                result['legacy_canvas_drafts'].append({'path': str(preview), **at})

    def directories(base):
        for path in listing(base):
            if path.name.startswith('.'):
                continue
            try:
                info = os.lstat(path)
                if storage._is_reparse_or_link(info):
                    error(path, 'Linked rollback scan directory')
                elif stat.S_ISDIR(info.st_mode):
                    yield path
            except OSError as problem:
                error(path, problem)

    def scan_work(work):
        document = checked(work, 'WORK.md', work=work.name)
        if document:
            try:
                raw, _ = storage.read_verified_file(work, 'WORK.md')
                metadata, _ = work_cli.parse_frontmatter(document, raw.decode('utf-8').splitlines())
                card_fields(metadata, document, work=work.name)
            except (work_cli.HarnessError, OSError, ValueError) as problem:
                error(document, problem, work=work.name)
        variants = checked(work, 'variants', directory=True, work=work.name)
        if variants:
            for variant in directories(variants):
                try:
                    scan_variant(work, variant)
                except Exception as problem:  # Any unreadable or malformed record requires Phase B.
                    error(variant, f'{type(problem).__name__}: {problem}', work=work.name, variant=variant.name)

    try:
        work_store = work_cli.works_root(Path(root))
        runtime = work_cli.runtime_root(Path(root))
    except (work_cli.HarnessError, OSError, ValueError) as problem:
        error('WorkStore', problem)
    else:
        base = checked(work_store.parent, work_store.name, directory=True)
        if base:
            for container in directories(base):
                for parent in directories(container) if container.name == 'archive' else (container,):
                    for work in directories(parent):
                        scan_work(work)
        for kind in ('account', 'series'):
            folder = checked(runtime.parent, f'{runtime.name}/control-plane/{kind}', directory=True)
            if folder:
                for path in listing(folder):
                    if path.suffix == '.json' and checked(folder, path.name):
                        data = read_object(path)
                        if data is not None:
                            card_fields(data, path)
    result['phase'] = 'A' if not any(result[kind] for kind in (*ROLLBACK_KINDS, 'errors')) else 'B'
    return result
