import subprocess
import tempfile
from pathlib import Path

from contracts.generation.canonical import ContractError, require, strict_json
from contracts.receipt.chain import validate_video_meta
from contracts.work.model import digest, encode
from core.ports.creation.runtime import ROOT, ffmpeg, ffprobe, node
from core.store.works.files import read


def run(driver, **options):
    script = Path(__file__).with_name(driver)
    frames = len(options["frames"]) if "frames" in options else options.get("plan", {}).get("frames", 0)
    proc = subprocess.run([node(), script], input=encode(options), capture_output=True, timeout=120 + frames)
    require(proc.returncode == 0, "runtime-error", proc.stderr.decode(errors="replace")[-1200:])
    return proc.stdout


def cover(title, seed, lock):
    require(0 < len(title) <= 96, "cover-title")
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp).resolve()
        run("cover.mjs", out=str(folder), title=title, seed=seed, browser=lock["browser"])
        return read(folder / "cover.png")


def _positive_int(value):
    require(type(value) is int or (isinstance(value, str) and value.isascii() and value.isdecimal()),
            "invalid-video")
    value = int(value)
    require(value > 0, "invalid-video")
    return value


def probe_video(path):
    path = Path(path).absolute()
    executable = ffprobe()
    try:
        proc = subprocess.run([executable, "-v", "error", "-protocol_whitelist", "file", "-count_frames",
                               "-show_streams", "-show_format", "-of", "json", str(path)],
                              capture_output=True, timeout=600)
    except subprocess.TimeoutExpired as error:
        raise ContractError("invalid-video", "ffprobe timeout") from error
    require(proc.returncode == 0 and not proc.stderr, "invalid-video", proc.stderr.decode(errors="replace")[-1200:])
    try:
        info = strict_json(proc.stdout)
        fmt, streams = info["format"], info["streams"]
        require("mp4" in fmt["format_name"].split(",") and fmt.get("tags", {}).get("major_brand") != "qt  "
                and len(streams) == 2, "invalid-video")
        video, = (stream for stream in streams if stream["codec_type"] == "video")
        audio, = (stream for stream in streams if stream["codec_type"] == "audio")
        require(video["codec_name"] == "h264" and video["pix_fmt"] == "yuv420p" and audio["codec_name"] == "aac",
                "invalid-video")
        width, height = _positive_int(video["width"]), _positive_int(video["height"])
        require(width % 2 == height % 2 == 0, "invalid-video")
        count = video.get("nb_read_frames")
        if count in (None, "", "N/A"):
            count = video["nb_frames"]
        return dict(schema="VideoMeta/v1", container="mp4", videoCodec="h264", pixFmt="yuv420p",
                    width=width, height=height, frames=_positive_int(count), audioCodec="aac",
                    sampleRate=_positive_int(audio["sample_rate"]), channels=_positive_int(audio["channels"]),
                    bytes=_positive_int(path.stat().st_size))
    except ContractError:
        raise
    except (KeyError, TypeError, ValueError, AttributeError) as error:
        raise ContractError("invalid-video") from error


def _capture(generation, plan, bundle, **options):
    request = dict(code=generation.code.decode(), plan=plan, lock=generation.runtime, **options)
    if bundle is not None:
        request["bundle"] = bundle
    result = strict_json(run("capture.mjs", **request))
    drivers = [Path(__file__).with_name("capture.mjs"), ROOT / "web/host/cdp.mjs", ROOT / "web/host/gpu.mjs"]
    return dict(result, mode="final", width=plan["width"], height=plan["height"],
                host=digest(generation.code), lock=generation.runtime,
                drivers={path.name: digest(path.read_bytes()) for path in drivers})


def capture(store, generation, plan, audio_key, master, *, bundle=None):
    encoder = ffmpeg()
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp).resolve()
        audio, video = folder / "master.wav", folder / "master.mp4"
        store.export_object(audio_key, audio)
        result = _capture(generation, plan, bundle, videoOut=str(video), ffmpeg=encoder,
                          audioPath=str(audio), master=master)
        meta = probe_video(video)
        validate_video_meta(meta, plan, master)
        return result, store.put_file(video), meta


def capture_markers(generation, plan, frame_indices, *, bundle=None):
    return _capture(generation, plan, bundle, frames=list(frame_indices))
