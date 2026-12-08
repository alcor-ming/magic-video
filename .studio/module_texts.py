"""Frozen module text declarations and per-Scene human acceptance."""
import json
from pathlib import Path
import os
import re
import subprocess
import tempfile

from work_requests import safe


CANVAS_SUFFIXES = {'.html', '.htm', '.js', '.mjs'}
CANVAS_SOURCE = re.compile(r"<canvas\b|createElement\(\s*(['\"])canvas\1\s*\)|\bOffscreenCanvas\b", re.I)
PAGE_SOURCE = re.compile(r'data-hf-page\b|\bdataset\s*\.\s*hfPage\b', re.I)
FAILURE_LIMIT = 4000
# Drafts registered by tools that apply the font closure and canvas rules record this in module_texts_rules.
RULES = 2


def _lock_json(path):
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except ValueError as error:
        raise ValueError(f'{path.name} is not valid JSON: {error}') from error
    if not isinstance(data, dict):
        raise ValueError(f'{path.name} must be a JSON object')
    return data


def _components(path):
    """The component list of COMPONENT_LOCK.json, with the lock header the component tools require."""
    from component_harness import PACKAGE_ALGORITHM
    data = _lock_json(path)
    if data.get('schema_version') not in (1, 2) or data.get('algorithm') != PACKAGE_ALGORITHM:
        raise ValueError(f'{path.name} requires schema_version 1 or 2 and algorithm {PACKAGE_ALGORITHM}')
    components = data.get('components', [])
    if not isinstance(components, list) or not all(isinstance(item, dict) for item in components):
        raise ValueError(f'{path.name} components must be a list of objects')
    return components


def has_canvas_source(project):
    """Whether the static project closure draws on a canvas (HTML/JS files only, no links)."""
    project = Path(project)
    for path in sorted(project.rglob('*')):
        if path.suffix.lower() not in CANVAS_SUFFIXES or path.is_symlink() or not path.is_file():
            continue
        if any(part in ('node_modules', '.runtime') for part in path.relative_to(project).parts):
            continue
        if CANVAS_SOURCE.search(path.read_text(encoding='utf-8', errors='replace')):
            return True
    return False


def has_page_font_scope(project):
    project = Path(project)
    lock = project / 'COMPONENT_LOCK.json'
    if lock.is_file():
        if any('page' in _module_asset(project, item)[1] for item in _components(lock)
               if item.get('asset_kind') == 'module'):
            return True
    for path in sorted(project.rglob('*')):
        if any(part in ('node_modules', '.runtime', 'runtime', 'vendor') for part in path.relative_to(project).parts):
            continue
        if path.suffix.lower() in CANVAS_SUFFIXES and not path.is_symlink() and path.is_file():
            if PAGE_SOURCE.search(path.read_text(encoding='utf-8', errors='replace')):
                return True
    return False


def needs_inventory(project, *, include_canvas=True, include_pages=True):
    """Font locks, module locks and (with include_canvas) canvas drawing all require an inventory."""
    project = Path(project)
    appearance = project / 'appearance-lock.json'
    if appearance.is_file() and _lock_json(appearance).get('card_fonts'):
        return True
    lock = project / 'COMPONENT_LOCK.json'
    if lock.is_file():
        try:
            components = _components(lock)
        except ValueError:
            return True  # a damaged component lock is never "no modules"; collection reports the damage
        if any(item.get('asset_kind') == 'module' for item in components):
            return True
    return (include_pages and has_page_font_scope(project)) or (include_canvas and has_canvas_source(project))


def texts_version(project):
    """Page font checks use version 3; preserve the earlier canvas-only and default versions."""
    try:
        if has_page_font_scope(project):
            return 3
    except ValueError:
        return 1  # Collection reports a damaged installation as an inventory failure.
    return 2 if needs_inventory(project, include_pages=False) and not needs_inventory(project, include_canvas=False, include_pages=False) else 1


def _failure_text(error):
    if isinstance(error, (subprocess.CalledProcessError, subprocess.TimeoutExpired)):
        output = error.stderr or error.stdout or ''
        if isinstance(output, bytes):
            output = output.decode('utf-8', 'replace')
        detail = output.strip() or str(error)
    else:
        detail = str(error)
    return detail[:FAILURE_LIMIT]


def collect(project, scenes, lock):
    with tempfile.TemporaryDirectory(prefix='module-texts-') as temporary:
        request = Path(temporary) / 'request.json'
        request.write_text(json.dumps({'project': str(project), 'scenes': scenes,
                                      'width': lock.get('width', 1920), 'height': lock.get('height', 1080)}))
        try:
            result = subprocess.run([os.environ.get('HYPERFRAMES_NODE', 'node'), str(Path(__file__).with_name('text_inventory.mjs')), str(request)],
                                    check=True, capture_output=True, text=True, timeout=120)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
            raise ValueError('Module text inventory failed: ' + _failure_text(error)) from error
        inventory = json.loads(result.stdout)
        if inventory.get('complete') is not True or not isinstance(inventory.get('items'), list):
            raise ValueError('Incomplete module text inventory')
        component_lock = Path(project) / 'COMPONENT_LOCK.json'
        assets = []
        if component_lock.is_file():
            for item in _components(component_lock):
                if item.get('asset_kind') == 'module':
                    assets.append(_module_asset(project, item))
        for item in inventory['items']:
            matches = [metadata for ref, metadata in assets if item.get('asset') in (ref, metadata['id'])]
            if not matches and item.get('asset') == 'project':
                # The project's own canvas: attached or non-embedded text only; it has no ownership declaration.
                item['ownership_allowed'] = item.get('kind') == 'attached' or not item.get('embedded')
                continue
            if len(matches) != 1:
                raise ValueError('Module text asset must identify one installed asset: ' + str(item.get('asset')))
            ownership = matches[0].get('text_ownership') or {}
            item['ownership_allowed'] = item.get('kind') == 'attached' or not item.get('embedded') or (
                ownership.get('mode') == 'embedded' and item.get('text_type') in ownership.get('kinds', []))
        return inventory


def _module_asset(project, item):
    """(ref, asset.json) of one installed module; any missing or unreadable part is a damaged lock."""
    from work_requests import RequestError
    ref, vendor = item.get('component_ref'), item.get('vendor_path')
    if not isinstance(ref, str) or not ref or not isinstance(vendor, str) or not vendor:
        raise ValueError('COMPONENT_LOCK.json module entry needs component_ref and vendor_path')
    try:
        metadata = json.loads(safe(project, vendor + '/asset.json').read_text(encoding='utf-8'))
    except (OSError, ValueError, RequestError) as error:
        raise ValueError(f'Module asset {ref} is unreadable: {error}') from error
    if not isinstance(metadata, dict):
        raise ValueError(f'Module asset {ref} asset.json must be an object')
    return ref.rsplit('@v', 1)[0], metadata


def inventory_or_failure(project, scenes, lock):
    """Collect, turning any collection failure into an inventory that blocking_errors reports."""
    try:
        return collect(project, scenes, lock)
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        return {'complete': False, 'failure': _failure_text(error), 'items': []}


TEXT_KINDS = ('attached', 'independent')


def blocking_errors(inventory):
    """Every reason an inventory blocks acceptance; text check and preview diagnose share this list."""
    if inventory.get('failure') is not None:
        return [{'kind': 'inventory_failed', 'detail': str(inventory['failure'])[:FAILURE_LIMIT]}]
    if inventory.get('complete') is not True or not isinstance(inventory.get('items'), list):
        return [{'kind': 'inventory_incomplete'}]
    errors = []
    dom = inventory.get('dom_fonts') or {}
    if dom.get('coverage') is False:
        errors.append({'kind': 'dom_font_coverage', 'missing': dom.get('missing', [])})
    pages = inventory.get('page_fonts') or {}
    if pages.get('coverage') is False:
        errors.append({'kind': 'page_font_coverage', 'missing': pages.get('missing', [])})
    for item in inventory['items']:
        if not item.get('embedded'):
            continue
        location = {key: item.get(key) for key in ('scene', 'asset', 'id')}
        if not item.get('scene'):
            errors.append({**location, 'kind': 'embedded_scene_missing'})
        if not item.get('font_coverage'):
            errors.append({**location, 'kind': 'font_glyph_missing', 'missing_characters': item.get('missing_characters', [])})
        if item.get('kind') not in TEXT_KINDS:
            errors.append({**location, 'kind': 'invalid_text_kind', 'text_kind': item.get('kind')})
        elif item.get('kind') == 'independent' and not item.get('ownership_allowed'):
            errors.append({**location, 'kind': 'undeclared_embedded_text'})
    return errors


def diagnostics(items):
    findings, delegated, reading = [], [], []
    for item in items:
        location = {key: item.get(key) for key in ('scene', 'asset', 'id', 'text_type')}
        numbers = re.findall(r'[+-]?\d+(?:[.,]\d+)*(?:%|％)?', item['text'])
        if numbers:
            findings.append({**location, 'kind': 'numeric_fact_review', 'numbers': numbers, 'verdict': None})
        if item.get('embedded'):
            delegated.append({**location, 'status': 'delegated' if item.get('ownership_allowed') else 'undeclared',
                              'checks': ['position', 'occlusion', 'layout_shift']})
            if item.get('kind') not in TEXT_KINDS:
                findings.append({**location, 'kind': 'invalid_text_kind'})
            elif item.get('kind') == 'independent' and not item.get('ownership_allowed'):
                findings.append({**location, 'kind': 'undeclared_embedded_text'})
            if item.get('font_coverage') is False:
                findings.append({**location, 'kind': 'font_glyph_missing'})
            seconds = item['end'] - item['start']
            reading.append({**location, 'seconds': seconds, 'characters': len(item['text'].strip()),
                            'characters_per_second': len(item['text'].strip()) / seconds, 'verdict': None})
    return {'findings': findings, 'layout': delegated, 'reading': reading}


MESSAGES = {
    'inventory_failed': 'Module text inventory failed',
    'inventory_incomplete': 'Embedded text inventory is incomplete',
    'page_font_coverage': 'Page font closure does not cover visible page characters or page ownership',
    'dom_font_coverage': 'Card font closure does not cover text/caption characters',
    'embedded_scene_missing': 'Embedded text requires a Scene identity',
    'font_glyph_missing': 'Embedded text font closure does not cover actual characters',
    'undeclared_embedded_text': 'Independent embedded text lacks an asset declaration',
    'invalid_text_kind': 'Embedded text kind must be attached or independent',
}


def confirmation(inventory, confirmed, *, automatic=False):
    errors = blocking_errors(inventory)
    if errors:
        raise ValueError(MESSAGES[errors[0]['kind']])
    embedded = [item for item in inventory['items'] if item.get('embedded')]
    scenes = sorted({item['scene'] for item in embedded})
    if scenes and (automatic or set(confirmed) != set(scenes)):
        raise ValueError('Confirm embedded text per Scene with --confirm-embedded: ' + ', '.join(scenes))
    return [{'scene': scene, 'confirmed': True} for scene in scenes]


# --- rollback guard: begin ---
# Self-contained: appended verbatim to an older module_texts.py when a rollback build must refuse
# Drafts registered under newer inventory rules. Uses nothing defined outside this block.
import json, re
from pathlib import Path

_ROLLBACK_CANVAS = re.compile(r"<canvas\b|createElement\(\s*(['\"])canvas\1\s*\)|\bOffscreenCanvas\b", re.I)


def _rollback_has_canvas(project):
    project = Path(project)
    for path in sorted(project.rglob('*')):
        if path.suffix.lower() not in {'.html', '.htm', '.js', '.mjs'} or path.is_symlink() or not path.is_file():
            continue
        if any(part in ('node_modules', '.runtime') for part in path.relative_to(project).parts):
            continue
        if _ROLLBACK_CANVAS.search(path.read_text(encoding='utf-8', errors='replace')):
            return True
    return False


def _rollback_needs_inventory_v1(project):
    appearance = project / 'appearance-lock.json'
    if appearance.is_file() and json.loads(appearance.read_text()).get('card_fonts'):
        return True
    lock = project / 'COMPONENT_LOCK.json'
    if not lock.is_file():
        return False
    for item in json.loads(lock.read_text())['components']:
        if item.get('asset_kind') == 'module':
            return True
    return False


def rollback_accept_guard(metadata, snapshot):
    """Why an older tool must refuse this Draft, or None when its own gate is enough."""
    version = metadata.get('module_texts_version')
    if version not in (None, 1):
        return f'Draft uses module_texts_version {version}; accept it with the newer tool'
    if (metadata.get('module_texts_rules') != 2 and _rollback_has_canvas(snapshot)
            and not _rollback_needs_inventory_v1(snapshot)):
        return 'Draft draws on an undeclared canvas; its embedded text needs the newer tool to confirm'
    return None
# --- rollback guard: end ---
