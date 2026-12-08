"""Read PSD structure and the saved composite; never render the layer stack."""
import io
import json
import os
import struct
import sys

from PIL import Image, ImageCms
from psd_tools import PSDImage, ParseLimits, ParseLimitError
from psd_tools.constants import Resource

MIB = 1024 * 1024
MAX_FILE = 50 * MIB
MAX_PIXELS = 16_777_216
MAX_NODES = 1000
MAX_DEPTH = 32


class Rejected(ValueError):
    pass


def preflight(path):
    size = os.path.getsize(path)
    if not 40 <= size <= MAX_FILE:
        raise Rejected("size" if size > MAX_FILE else "invalid")
    with open(path, "rb") as source:
        sig, version, reserved, channels, height, width, depth, mode = struct.unpack(">4sH6sHIIHH", source.read(26))
        if sig != b"8BPS" or reserved != b"\x00" * 6:
            raise Rejected("invalid")
        if version != 1:
            raise Rejected("version")
        if depth != 8 or mode != 3:
            raise Rejected("variant")
        if not (0 < width <= 16384 and 0 < height <= 16384 and width * height <= MAX_PIXELS):
            raise Rejected("canvas")
        if not 3 <= channels <= 56:
            raise Rejected("invalid")

        def length(end):
            if source.tell() + 4 > end:
                raise Rejected("invalid")
            value, = struct.unpack(">I", source.read(4))
            if source.tell() + value > end:
                raise Rejected("invalid")
            return value

        for _ in range(2):  # Color mode data and image resources.
            source.seek(length(size), os.SEEK_CUR)
        layer_length = length(size - 2)
        layer_end = source.tell() + layer_length
        if layer_length:
            info_length = length(layer_end)
            if info_length:
                if info_length < 2:
                    raise Rejected("invalid")
                (records,) = struct.unpack(">h", source.read(2))
                # Each group consumes two PSD records (start and end).
                if abs(records) > MAX_NODES * 2:
                    raise Rejected("structure")
        source.seek(layer_end)
        if source.read(2) not in (b"\x00\x00", b"\x00\x01", b"\x00\x02", b"\x00\x03"):
            raise Rejected("invalid")


def structure(document):
    rows = []
    groups = 0
    # Topmost Photoshop layer first, with stable position-based IDs.
    def visit(container, parent="", depth=0):
        nonlocal groups
        for position, layer in enumerate(reversed(container)):
            if depth > MAX_DEPTH or len(rows) >= MAX_NODES:
                raise Rejected("structure")
            key = f"{parent}.{position}" if parent else str(position)
            group = layer.is_group()
            if group and depth >= MAX_DEPTH:
                raise Rejected("structure")
            rows.append({"id": key, "name": str(layer.name)[:160], "kind": str(layer.kind)[:32],
                         "depth": depth, "visible": bool(layer.visible), "group": group})
            if group:
                groups += 1
                visit(layer, key, depth + 1)
    visit(document)
    return rows, groups


def normalize(image, profile):
    rgba = image.convert("RGBA")
    if profile:
        with rgba.convert("RGB") as rgb:
            converted = ImageCms.profileToProfile(rgb, ImageCms.getOpenProfile(io.BytesIO(profile)),
                                                  ImageCms.createProfile("sRGB"), outputMode="RGB")
        with converted, rgba.getchannel("A") as alpha:
            converted.putalpha(alpha)
            rgba.close()
            rgba = converted.copy()
    return rgba


def inspect(source, preview_path, layers_path):
    preflight(source)
    document = PSDImage.open(source, max_alloc_bytes=192 * MIB,
                             parse_limits=ParseLimits(max_read_bytes=MAX_FILE, max_total_bytes=200 * MIB,
                                                      max_objects=250_000, max_nesting_depth=48))
    rows, groups = structure(document)
    has_composite = document.has_preview()
    has_thumbnail = document.has_thumbnail()
    preview = {"status": "unavailable", "source": None}
    if has_composite or has_thumbnail:
        origin = "embedded_composite" if has_composite else "embedded_thumbnail"
        try:
            image = document.topil(apply_icc=False) if has_composite else document.thumbnail()
            if image is None:
                raise ValueError("No saved pixels")
            with image:
                icc = document.image_resources.get_data(Resource.ICC_PROFILE) if has_composite else None
                with normalize(image, icc) as rgba:
                    rgba.thumbnail((2048, 2048), Image.Resampling.LANCZOS)
                    with rgba.getchannel("A") as alpha:
                        visible = alpha.getbbox() is not None
                    rgba.save(preview_path, format="PNG")
                    preview = {"status": "ready", "source": origin, "width": rgba.width, "height": rgba.height,
                               "visible": visible, "colorHandling": "embedded_icc_to_srgb" if icc else "assumed_srgb"}
        except Exception:
            preview = {"status": "failed", "source": origin}
            if os.path.exists(preview_path):
                os.unlink(preview_path)
    with open(layers_path, "w", encoding="utf-8") as output:
        json.dump({"layers": rows}, output, ensure_ascii=True)
    return {"type": "psd", "format": "psd", "processorVersion": "psd-v1", "width": document.width,
            "height": document.height, "colorMode": "RGB", "bitDepth": 8,
            "hasComposite": has_composite, "hasThumbnail": has_thumbnail,
            "layerCount": len(rows) - groups, "groupCount": groups, "nodeCount": len(rows), "preview": preview}


if __name__ == "__main__":
    try:
        result = {"technical": inspect(*sys.argv[1:])}
    except Rejected as error:
        result = {"error": str(error)}
    except (ParseLimitError, RecursionError, MemoryError):
        result = {"error": "structure"}
    except Exception:
        result = {"error": "invalid"}
    print(json.dumps(result))
