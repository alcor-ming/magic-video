"""Offline admission gate for per-work HTML/SVG + GSAP custom scene modules."""

import re

from contracts.generation.canonical import require
from .static import LFS, decode, normalize, scan_text

SCENE_MODULE_LIMIT = 512 * 1024
SVG_NAMESPACE_URLS = (
    "http://www.w3.org/2000/svg",
    "http://www.w3.org/1999/xlink",
)

COMMENT_STRIP = re.compile(r"//[^\r\n]*|/\*[\s\S]*?\*/")
PATH_TRAVERSAL = re.compile(r"(?:^|[\s'\"`/\\(\[{:,;=])\.\.(?:/|\\)|%2e%2e", re.I)
MODULE_IMPORT = re.compile(
    r"(?:^|[;{}\r\n])\s*import\b(?!\s*\.\s*meta)"
    r"|\bimport\s*\("
    r"|(?:^|[;{}\r\n])\s*export\b[^;\r\n]*\bfrom\s*['\"`]"
    r"|\brequire\s*\(",
    re.M,
)
NETWORK_API = re.compile(
    r"\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts"
    r"|Worker|SharedWorker|ServiceWorker|serviceWorker)\b"
    r"|\bwindow\s*\.\s*open\b"
    r"|\bdocument\s*\.\s*domain\b"
)
REMOTE_CSS = re.compile(r"@import\b", re.I)
REMOTE_FONT = re.compile(r"@font-face\b|\bnew\s+FontFace\b|\bFontFace\s*\(", re.I)
CSS_URL = re.compile(r"\burl\s*\(\s*['\"]?(?!#)", re.I)
FORBIDDEN_TAG = re.compile(
    r"<\s*/?\s*(?:[\w.-]+:)?(?:video|audio|iframe|frame|frameset|object|embed"
    r"|script|link|meta|base|canvas|foreignobject|applet|portal|source|track)(?=[\s/>]|$)",
    re.I,
)
FORBIDDEN_CREATE = re.compile(
    r"\bcreateElement(?:NS)?\s*\([^)]*['\"`](?:video|audio|iframe|frame|frameset|object|embed"
    r"|script|link|meta|base|canvas|foreignobject|applet|portal|source|track)['\"`]",
    re.I,
)
FORBIDDEN_MEDIA_API = re.compile(
    r"\b(?:HTML(?:Video|Audio|Media|IFrame|Frame|Object|Embed|Script|Canvas)Element"
    r"|AudioContext|webkitAudioContext|OfflineAudioContext|webkitOfflineAudioContext"
    r"|MediaSource|ManagedMediaSource|MediaRecorder|MediaStream"
    r"|VideoFrame|VideoDecoder|AudioDecoder|BroadcastChannel"
    r"|CustomElementRegistry|customElements)\b"
    r"|\bnew\s+Audio\b"
)
DYNAMIC_EVAL = re.compile(
    r"\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(|\bdocument\s*\.\s*write(?:ln)?\b"
)
NONDETERMINISTIC = re.compile(
    r"\b(?:requestAnimationFrame|cancelAnimationFrame|setInterval|setTimeout"
    r"|queueMicrotask)\b"
    r"|\bperformance\s*\.\s*now\b"
    r"|\bDate\s*\.\s*now\b|\bnew\s+Date\b"
    r"|\bMath\s*\.\s*random\b|\bcrypto\s*\.\s*getRandomValues\b"
    r"|\bticker\s*\.\s*(?:wake|add|fps|lagSmoothing)\b"
)
MOUNT_EXPORT = re.compile(
    r"\bexport\s+(?:async\s+)?function\s+mount\b"
    r"|\bexport\s+(?:const|let|var)\s+mount\b"
    r"|\bexport\s*\{[^}]*\bmount\b[^}]*\}"
    r"|\bexport\s+default\b"
)


def inspect_scene_module(path, data):
    """Validate an offline custom HTML/SVG + GSAP scene module before import or execution."""
    require(isinstance(data, (bytes, bytearray)) and 0 < len(data) <= SCENE_MODULE_LIMIT, "scene-module-size")
    require(not data.lstrip().startswith(LFS), "lfs-pointer")
    source = decode(bytes(data))
    scan_text(source, urls=SVG_NAMESPACE_URLS, allow_svg=True, language="mjs")
    views = dict.fromkeys((
        source,
        normalize(source, "js"),
        normalize(source, "path"),
        normalize(source, "css"),
    ))
    for view in views:
        require(not PATH_TRAVERSAL.search(view), "path-traversal")
        require(not NETWORK_API.search(view), "scene-module-network")
        require(not REMOTE_CSS.search(view), "scene-module-remote-css")
        require(not REMOTE_FONT.search(view), "scene-module-remote-font")
        require(not CSS_URL.search(view), "scene-module-external-url")
        require(not FORBIDDEN_TAG.search(view) and not FORBIDDEN_CREATE.search(view)
                and not FORBIDDEN_MEDIA_API.search(view), "scene-module-media")
        require(not DYNAMIC_EVAL.search(view), "scene-module-eval")
        require(not NONDETERMINISTIC.search(view), "scene-module-nondeterministic")
    stripped = COMMENT_STRIP.sub("", source)
    require(not MODULE_IMPORT.search(stripped), "scene-module-import")
    require(MOUNT_EXPORT.search(stripped), "scene-module-entry")
    return source
