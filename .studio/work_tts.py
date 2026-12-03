"""Explicit Variant speech generation and transactional adoption into the existing project."""
from html import escape, unescape
from html.parser import HTMLParser
import json
import os
import re
import shutil
from pathlib import Path

import alignment_audit
import explainer
import storage
import tts
from component_harness import package_write_lock


def generation_config(state, explicit=None):
    local = json.loads(os.environ.get('HYPERFRAMES_AI_RESOLVED_CONFIG', '{}'))
    tools = local.get('tools', {})
    config = dict(explicit if explicit is not None else tools.get('tts', {}))
    values = state.get('design_values', {})
    defaults = {}
    voice = values.get('voice.ref')
    if voice:
        voices = tools.get('voices', {})
        if voice not in voices or not isinstance(voices[voice], dict):
            raise ValueError('TTS voice is not mapped in local tools.voices: ' + voice)
        defaults.update(voices[voice])
    if 'voice.duration_factor' in values:
        defaults['duration_factor'] = values['voice.duration_factor']
    config['options'] = ({**config.get('options', {}), **defaults} if explicit is None
                         else {**defaults, **config.get('options', {})})
    return tts.configuration(config)


def verify(variant, api):
    state = api.read_json(variant / 'variant.yaml')
    audio = state.get('audio')
    if not isinstance(audio, dict) or audio.get('source') != 'tts':
        return
    text = api.script_text(api.input_path(variant, 'SCRIPT.md'))
    if tts.digest(text.encode()) != audio.get('script_sha256'):
        raise ValueError('Narration changed; generate/adopt matching speech and rebuild timing')
    rows = tts.segments(api.script_text(api.input_path(variant, 'SCRIPT.md'), anchors=True))
    if tts.digest(tts.json_bytes(rows)) != audio.get('anchors_sha256'):
        raise ValueError('Narration anchors changed; adopt matching speech and rebuild timing')
    project = variant / 'project'
    path = storage.scoped_path(project, audio['path'])
    if api.file_sha256(path) != audio['sha256']:
        raise ValueError('Formal TTS audio changed')
    alignment = state.get('alignment', {})
    path = storage.scoped_path(project, alignment['path'])
    if api.file_sha256(path) != alignment['sha256']:
        raise ValueError('Formal TTS alignment changed')
    for name, expected in alignment.get('derived', {}).items():
        if api.file_sha256(storage.scoped_path(project, name)) != expected:
            raise ValueError('Formal TTS timing changed; adopt the measured alignment again')
    html = (project / 'index.html').read_text(encoding='utf-8')
    try:
        unchanged = voice_block(html, audio['path'], audio['duration']) == html
    except ValueError:
        unchanged = False
    if not unchanged:
        raise ValueError('Formal TTS voice track changed')


class AudioGroups(HTMLParser):
    """Collect live group IDs, excluding inert markup and ambiguous attributes."""
    CDATA_CONTENT_ELEMENTS = ('script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes')

    def __init__(self, html):
        super().__init__()
        self.template_depth = 0
        self.ids = set()
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        if tag == 'template':
            self.template_depth += 1
        if not self.template_depth and tag == 'hf-audio-group':
            ids = [value for key, value in attrs if key == 'id']
            if len(ids) == 1 and ids[0]:
                self.ids.add(ids[0])

    def handle_endtag(self, tag):
        if tag == 'template' and self.template_depth:
            self.template_depth -= 1

    def handle_startendtag(self, tag, attrs):
        # HTML ignores the self-closing slash on non-void elements.
        self.handle_starttag(tag, attrs)


def voice_block(html, path, duration, *, previous_audio=None):
    start, end = '<!-- harness-voice:start -->', '<!-- harness-voice:end -->'
    block = (start + '\n<audio id="harness-voice" data-audio-role="voice" data-start="0" '
             f'data-duration="{duration}" data-track-index="5" src="{escape(path, quote=True)}"></audio>\n' + end)
    outside = html
    if start in html or end in html:
        if html.count(start) != 1 or html.count(end) != 1 or html.index(start) > html.index(end):
            raise ValueError('Invalid generated voice markers')
        before, tail = html.split(start)
        original, after = tail.split(end)
        routing = re.search(r'<audio (data-audio-group="([^"]+)" )id="harness-voice"', original)
        if (routing and start + original.replace(routing[1], '', 1) + end == block
                and unescape(routing[2]) in AudioGroups(html).ids):
            block = block.replace('<audio ', '<audio ' + routing[1], 1)
        elif (routing and previous_audio and previous_audio.get('source') == 'tts'
              and voice_block(html, previous_audio['path'], previous_audio['duration']) == html):
            block = block.replace('<audio ', '<audio ' + routing[1], 1)
        outside = before + after
    if re.search(r'<audio\b[^>]*data-audio-role\s*=\s*[\"\']voice[\"\']', outside, re.I):
        raise ValueError('Project already has a manual voice track; remove it before TTS adoption')
    if start in html:
        return before + block + after
    at = explainer.BodyEnd(html).end
    if at is None:
        raise ValueError('TTS adoption requires project index.html with a closing body')
    return html[:at] + block + '\n' + html[at:]


def audited_alignment(work, variant, args, text, rows, script_hash):
    """Shared by audit and adopt: candidate coverage, evidence identity, cue build and mechanical audit."""
    report = tts.candidate(variant, args.candidate)
    if report['request']['script_sha256'] != script_hash or report['request']['segments'] != [
            {**row, 'options': stored['options']} for row, stored in zip(rows, report['request']['segments'])] or len(rows) != len(report['request']['segments']):
        raise ValueError('Formal speech must cover all current Script anchors; generate a full candidate')
    alignment_path = storage.scoped_path(work, args.alignment)
    if not alignment_path.is_file() or alignment_path.stat().st_nlink != 1:
        raise ValueError('Alignment must be a regular Work-local file')
    alignment_bytes = alignment_path.read_bytes()
    evidence = json.loads(alignment_bytes)
    if not isinstance(evidence, dict) or evidence.get('audio_sha256') != report['files']['audio.wav']:
        raise ValueError('Alignment must identify this candidate audio SHA-256')
    problems = alignment_audit.evidence_errors(evidence)
    if problems:
        raise ValueError(problems[0])
    cues, sections = tts.aligned_sections(text, rows, alignment_bytes, report['duration'])
    checked = alignment_audit.audit(cues['characters'], Path(report['path']) / 'audio.wav', report['duration'])
    checked = {'schema_version': 1, 'audio_sha256': evidence['audio_sha256'], 'method': evidence['method'],
               'engine': evidence.get('engine'), 'alignment_sha256': tts.digest(alignment_bytes), **checked}
    return report, alignment_bytes, evidence, cues, sections, checked


def command(root, args, api):
    if not args.work_override or not args.variant_override:
        raise ValueError('TTS requires explicit --work and --variant')
    work, _ = api.selected_work(root, args)
    api.require_workflow(work, 'hyperframes_video')
    variant, state = api.selected_variant(root, work, args)
    script = api.input_path(variant, 'SCRIPT.md')
    data = script.read_bytes()
    # Match Path.read_text's universal newline handling for the public script text digest.
    document = data.decode('utf-8').replace('\r\n', '\n').replace('\r', '\n')
    metadata, _ = api.parse_frontmatter(script, document.splitlines())
    body = api.frontmatter_body(document)
    text = api.script_narration(body)
    script_hash = tts.digest(text.encode('utf-8'))
    if args.tts_command == 'generate':
        api.require_script_sha256(script_hash, getattr(args, 'script_sha256', None))
    snapshot = (script, tts.digest(data), metadata.get('revision'))
    if (api.script_confirmation(variant, state, snapshot=snapshot)
            and metadata.get('approval') not in {'approved', 'not_required'}):
        raise ValueError('SCRIPT.md still requires approval')
    anchored = api.script_narration(body, anchors=True)
    rows = tts.segments(anchored)
    if args.tts_command in {'generate', 'import-batch'}:
        config = generation_config(state, api.read_json(Path(args.config)) if args.config else None)
        anchors = getattr(args, 'anchor', None)
        selected = tts.segments(anchored, anchors) if anchors else rows
        report = (tts.import_batch(variant, selected, config, script_hash, args.batch)
                  if args.tts_command == 'import-batch' else tts.generate(variant, selected, config, script_hash))
        if tts.digest(api.script_text(script).encode()) != script_hash:
            raise ValueError('Script changed during synthesis; candidate retained but not adopted')
        api.print_result(root, args, {key: report[key] for key in ('id', 'path', 'duration', 'status', 'alignment')})
        return
    if args.tts_command == 'audit':
        report, alignment_bytes, evidence, cues, _, checked = audited_alignment(work, variant, args, text, rows, script_hash)
        api.print_result(root, args, {**checked, 'candidate': args.candidate, 'method': evidence['method'],
                                      'engine': evidence.get('engine')})
        return
    with api.naming_lock(root), package_write_lock(storage.scoped_path(variant, '.runtime/component-install.lock')):
        state = api.read_json(variant / 'variant.yaml')
        report, alignment_bytes, evidence, cues, sections, checked = audited_alignment(work, variant, args, text, rows, script_hash)
        if not checked['ok']:
            raise ValueError('Alignment audit failed: ' + '; '.join(checked['errors']))
        cues['sources'].update(audio_sha256=evidence['audio_sha256'], method=evidence['method'])
        sections.update(audio_sha256=report['files']['audio.wav'], script_sha256=script_hash)
        project = storage.scoped_path(variant, 'project')
        voice_name = 'assets/voice/' + args.candidate + '.wav'
        voice = storage.scoped_path(project, voice_name)
        audio_bytes = (Path(report['path']) / 'audio.wav').read_bytes()
        if voice.exists() and (voice.stat().st_nlink != 1 or voice.read_bytes() != audio_bytes):
            raise ValueError('Refusing to replace different or linked voice media')
        index = storage.scoped_path(project, 'index.html')
        html = index.read_text(encoding='utf-8')
        updated = voice_block(html, voice_name, report['duration'], previous_audio=state.get('audio'))
        names = {'runtime/cues.json': tts.json_bytes(cues), 'runtime/section_map.json': tts.json_bytes(sections),
                 'runtime/voice-alignment.json': alignment_bytes, 'runtime/alignment-report.json': tts.json_bytes(checked),
                 voice_name: audio_bytes}
        runtime = storage.scoped_path(project, 'runtime/cues.js')
        if not runtime.exists():
            names['runtime/cues.js'] = (Path(api.__file__).parent / 'runtime/cues.js').read_bytes() if hasattr(api, '__file__') else (root / '.studio/runtime/cues.js').read_bytes()
        paths = [storage.scoped_path(project, name) for name in names]
        plan = variant / 'ANIMATION_PLAN.md'
        config_path = storage.scoped_path(project, 'project-config.json')
        paths += [index, config_path, plan, variant / 'variant.yaml']
        for path in paths:
            if path.exists() and (path.is_symlink() or path.stat().st_nlink != 1):
                raise ValueError('TTS adoption refuses linked files')
        before = {path: path.read_bytes() if path.exists() else None for path in paths}
        if tts.digest(api.script_text(script).encode()) != script_hash:
            raise ValueError('Script changed before speech adoption')
        carried = None
        try:
            for name, data in names.items():
                target = storage.scoped_path(project, name)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
            api.atomic_write(index, updated)
            explainer.declare_files(project, [*names, 'runtime/cues.js'])
            state.update(audio={'source': 'tts', 'path': voice_name, 'sha256': report['files']['audio.wav'],
                                'duration': report['duration'], 'candidate': args.candidate, 'script_sha256': script_hash,
                                'anchors_sha256': tts.digest(tts.json_bytes(rows))},
                         alignment={'path': 'runtime/voice-alignment.json', 'sha256': tts.digest(alignment_bytes),
                                    'derived': {name: tts.digest(names[name]) for name in
                                                ('runtime/cues.json', 'runtime/section_map.json', 'runtime/alignment-report.json')}},
                         accepted_preview=None, current_final=None)
            original = api.read_frontmatter(plan)
            metadata = {**original, **api.plan_metadata(variant, state)}
            metadata['revision'] = max(metadata.get('revision', 1), state.get('plan_revision', 1)) + 1
            metadata['status'] = 'draft'
            state['plan_revision'] = metadata['revision']
            if metadata.get('reference_memory_sha256'):
                carried = api.visual_memory.carry(variant, original.get('revision', 1), metadata['revision'],
                                                  metadata['reference_memory_sha256'])
            api.atomic_write(plan, '---\n' + json.dumps(metadata, ensure_ascii=False) + '\n---\n'
                             + api.plan_metadata_body(api.document_body(plan), metadata))
            api.write_variant(variant, state)
            verify(variant, api)
        except Exception:
            if carried is not None:
                shutil.rmtree(carried)
            for path, data in before.items():
                if data is None:
                    path.unlink(missing_ok=True)
                else:
                    path.write_bytes(data)
            raise
    api.print_result(root, args, {'status': 'aligned', 'candidate': args.candidate, 'audio': state['audio'],
                                  'section_map': str(project / 'runtime/section_map.json'),
                                  'suspects': len(checked['suspects']),
                                  'alignment_report': str(project / 'runtime/alignment-report.json')})
